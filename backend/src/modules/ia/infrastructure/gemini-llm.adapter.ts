import { GoogleGenAI, type Content } from '@google/genai';
import { Injectable, Logger } from '@nestjs/common';

import { AsistenteNoDisponibleError } from '../domain/errors/ia.errors';
import type {
  LlmPort,
  PeticionEstructurada,
  RespuestaEstructurada,
} from '../domain/ports/llm.port';
import type {
  PeticionTranscripcion,
  RespuestaTranscripcion,
  TranscriptorPort,
} from '../domain/ports/transcriptor.port';
import { sanitizarPii } from '../domain/sanitizador-pii';

/** Partes multimodales en el formato que acepta `generateContent`. */
type ContenidoMultimodal = Content[];

/**
 * Adaptador del gateway sobre Google AI Studio (Gemini).
 *
 * POR QUE EL PUERTO NO CAMBIA AL CAMBIAR DE PROVEEDOR
 *
 * Los dos proveedores resuelven la salida estructurada de forma distinta:
 * Anthropic con uso forzado de herramienta, Gemini con `responseJsonSchema` y
 * `responseMimeType: application/json`. Esa diferencia se queda ENTERA dentro de
 * este archivo; `LlmPort`, los casos de uso y el contrato Zod no se tocaron.
 * Es exactamente lo que el puerto existia para permitir, y el cambio de
 * proveedor es la prueba de que la abstraccion no era decorativa.
 *
 * La consecuencia practica es que `EsquemaHerramienta.nombre` y `.descripcion`
 * no se usan aqui: Gemini no declara herramientas, declara la forma de la
 * respuesta. No se elimina del puerto porque otro proveedor —o el propio
 * Anthropic si se volviera a el— si los necesita.
 *
 * SANITIZA SIEMPRE ANTES DE ENVIAR, igual que el adaptador anterior. Es la
 * garantia estructural del Modulo 6: ningun caso de uso puede saltarsela porque
 * no tiene otra via de llegar al modelo (ASVS V8.3.2).
 */
@Injectable()
export class GeminiLlmAdapter implements LlmPort, TranscriptorPort {
  private readonly logger = new Logger(GeminiLlmAdapter.name);
  private readonly cliente: GoogleGenAI;

  readonly identificadorModelo: string;

  private static readonly MAX_TOKENS_POR_DEFECTO = 512;

  /**
   * @param modelo Version exacta, no un alias movil. `triaje_sesiones.modelo`
   * guarda este valor y la evaluacion del clasificador se agrupa por el: con un
   * alias que apunta a modelos distintos con el tiempo, dos filas identicas
   * vendrian de modelos distintos y la metrica dejaria de significar algo.
   * Configurable por entorno para poder subir de version sin tocar codigo.
   */
  constructor(apiKey: string, modelo: string) {
    this.cliente = new GoogleGenAI({ apiKey });
    this.identificadorModelo = modelo;
  }

  /**
   * Intentos TOTALES, no reintentos adicionales. Tres es el techo porque cada
   * uno se factura: un reintento agresivo convierte un pico del proveedor en
   * una factura multiplicada sin mejorar mucho la probabilidad de exito.
   */
  private static readonly MAX_INTENTOS = 3;

  /**
   * Presupuesto total de la operacion, reintentos incluidos.
   *
   * ESTE NUMERO ESTA ATADO AL `keepAliveTimeout` DE 65 s DE `main.ts`, y no es
   * una coincidencia que convenga romper. Si la cadena de reintentos se pasara
   * de ese plazo, el proxy de Next cerraria la conexion con ECONNRESET y el
   * doctor veria un 500 opaco en vez de la degradacion controlada — que es
   * exactamente el defecto que se corrigio el 2026-09-21.
   *
   * 45 s deja margen para que el ultimo intento termine y la respuesta viaje.
   * Se han medido llamadas legitimas de 28 s a este modelo, asi que el margen no
   * es teorico: sin este freno, tres intentos lentos seguidos romperian el
   * proxy.
   *
   * DESDE EL 2026-10-07 EL PRESUPUESTO TAMBIEN ACOTA CADA INTENTO, no solo la
   * decision de reintentar. Antes, un unico intento lento no tenia techo: el
   * freno se consultaba despues de que la llamada volviera, y una llamada de
   * 61 s —medida ese dia contra este modelo con un audio de 11 s— lo atravesaba
   * entera. Ahora cada intento se aborta al agotar lo que quede del
   * presupuesto, de modo que la operacion completa termina en 45 s pase lo que
   * pase y el cliente recibe el 503 controlado en vez de un corte del proxy.
   *
   * La cadena de plazos, de dentro afuera, tiene que ser creciente:
   *   45 s este presupuesto  <  60 s `proxyTimeout` de Next  <  65 s keep-alive.
   * El proxy de Next corta a los 30 s POR DEFECTO, por debajo de este
   * presupuesto; el frontend lo sube a 60 s en `next.config.ts`.
   *
   * Abortar NO cancela la facturacion: el proveedor puede terminar y cobrar la
   * llamada igualmente. Lo que se protege es la respuesta al usuario.
   */
  private static readonly PRESUPUESTO_TOTAL_MS = 45_000;

  /** Espera antes de cada reintento. Un pico de demanda rara vez dura mas. */
  private static readonly ESPERAS_MS = [1_000, 3_000] as const;

  async completarEstructurado(
    peticion: PeticionEstructurada,
  ): Promise<RespuestaEstructurada> {
    // Minimizacion ANTES de cruzar la frontera del sistema. Una sola vez y no en
    // cada intento: es una funcion pura, el resultado seria identico.
    const saneado = sanitizarPii(peticion.textoUsuario);

    const datos = await this.conReintentos((plazoMs) =>
      this.generarJson(saneado.texto, {
        sistema: peticion.sistema,
        esquema: peticion.herramienta.esquemaEntrada,
        maxTokens: peticion.maxTokens,
        plazoMs,
      }),
    );

    return {
      datos,
      modelo: this.identificadorModelo,
      redacciones: saneado.redacciones,
      huboRedacciones: saneado.huboRedacciones,
    };
  }

  /**
   * Transcripcion de audio (`TranscriptorPort`).
   *
   * MISMO ADAPTADOR, MISMO CAMINO DE LLAMADA, Y ES A PROPOSITO: el presupuesto
   * de 45 s, los reintentos acotados, la deteccion de bloqueos y la traduccion
   * de fallos a 503 se escribieron una vez y aplican igual a un audio. Duplicar
   * ese codigo en un segundo adaptador habria dejado dos politicas de reintento
   * que tarde o temprano divergirian.
   *
   * LO UNICO QUE CAMBIA ES QUE NO HAY SANITIZACION, y no es un olvido: no hay
   * texto que sanitizar. Ver la cabecera de `TranscriptorPort`.
   *
   * El audio viaja INLINE en base64 y no por la API de archivos del proveedor.
   * La API de archivos lo dejaria almacenado en el lado del proveedor durante
   * horas, y la regla de este endpoint es que el audio no sobrevive a la
   * peticion en ninguna parte que el sistema controle — subirlo a un almacen
   * ajeno seria la forma mas contradictoria de cumplirla.
   */
  async transcribirAudio(
    peticion: PeticionTranscripcion,
  ): Promise<RespuestaTranscripcion> {
    const contenido: ContenidoMultimodal = [
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: peticion.mime,
              data: Buffer.from(peticion.audio).toString('base64'),
            },
          },
        ],
      },
    ];

    const datos = await this.conReintentos((plazoMs) =>
      this.generarJson(contenido, {
        sistema: peticion.sistema,
        esquema: peticion.herramienta.esquemaEntrada,
        maxTokens: peticion.maxTokens,
        plazoMs,
      }),
    );

    return { datos, modelo: this.identificadorModelo };
  }

  /**
   * Ejecuta `operacion` con la politica de reintentos, pasandole en cada
   * intento lo que queda del presupuesto total para que no lo exceda.
   */
  private async conReintentos(
    operacion: (plazoMs: number) => Promise<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> {
    const inicio = Date.now();

    for (let intento = 1; ; intento += 1) {
      try {
        return await operacion(
          GeminiLlmAdapter.PRESUPUESTO_TOTAL_MS - (Date.now() - inicio),
        );
      } catch (causa) {
        const quedanIntentos = intento < GeminiLlmAdapter.MAX_INTENTOS;
        const espera = GeminiLlmAdapter.ESPERAS_MS[intento - 1] ?? 0;
        const transcurrido = Date.now() - inicio;
        const cabeEnElPresupuesto =
          transcurrido + espera < GeminiLlmAdapter.PRESUPUESTO_TOTAL_MS;

        if (!esTransitorio(causa) || !quedanIntentos || !cabeEnElPresupuesto) {
          throw causa;
        }

        this.logger.warn(
          `El proveedor rechazo la llamada por sobrecarga (intento ${intento}` +
            ` de ${GeminiLlmAdapter.MAX_INTENTOS}). Reintentando en ${espera} ms.`,
        );
        await new Promise((resolver) => setTimeout(resolver, espera));
      }
    }
  }

  /**
   * Un intento contra el proveedor, con salida JSON obligatoria.
   *
   * Recibe el contenido YA PREPARADO: texto sanitizado o partes de audio. Este
   * metodo no decide que se envia, solo como se envia y como se interpreta lo
   * que vuelve.
   */
  private async generarJson(
    contenido: string | ContenidoMultimodal,
    opciones: {
      readonly sistema: string;
      readonly esquema: Record<string, unknown>;
      readonly maxTokens: number | undefined;
      /** Tope de ESTE intento: lo que queda del presupuesto total. */
      readonly plazoMs: number;
    },
  ): Promise<Record<string, unknown>> {
    let texto: string | undefined;
    try {
      const respuesta = await this.cliente.models.generateContent({
        model: this.identificadorModelo,
        contents: contenido,
        config: {
          systemInstruction: opciones.sistema,
          // Ambos campos son obligatorios juntos: `responseJsonSchema` exige
          // declarar el mime type, y omitirlo devuelve prosa.
          responseMimeType: 'application/json',
          responseJsonSchema: paraGemini(opciones.esquema),
          maxOutputTokens:
            opciones.maxTokens ?? GeminiLlmAdapter.MAX_TOKENS_POR_DEFECTO,
          /*
            Temperatura 0: la clasificacion tiene que ser reproducible. Si el
            mismo sintoma diera urgencias distintas en dos llamadas, la
            evaluacion del clasificador no mediria el clasificador sino el ruido.
          */
          temperature: 0,
          /*
            Razonamiento desactivado. Clasificar un sintoma en tres niveles no lo
            necesita, y el presupuesto de pensamiento se factura igual que la
            salida. Es coherente con el limite de 10/min del endpoint: este es el
            unico punto del sistema cuyo coste marginal es dinero real.
          */
          thinkingConfig: { thinkingBudget: 0 },
          abortSignal: AbortSignal.timeout(Math.max(opciones.plazoMs, 1)),
        },
      });

      /*
        Los filtros de seguridad de Gemini pueden bloquear la peticion, y en este
        dominio no es hipotetico: un sintoma legitimo puede mencionar hemorragia
        o traumatismo. Cuando eso pasa no hay candidatos y `text` viene vacio, asi
        que hay que mirar `promptFeedback` para no confundir un bloqueo con un
        fallo de red — el remedio de cada caso es distinto.
      */
      const bloqueo = respuesta.promptFeedback?.blockReason;
      if (bloqueo !== undefined) {
        this.logger.error(
          `El proveedor bloqueo la peticion por filtros de seguridad (${bloqueo})`,
        );
        throw new AsistenteNoDisponibleError();
      }

      texto = respuesta.text;
    } catch (causa) {
      if (causa instanceof AsistenteNoDisponibleError) {
        throw causa;
      }
      /*
        Se traga el detalle a proposito. El error del SDK puede llevar la URL del
        proveedor, cabeceras y fragmentos del cuerpo enviado — y el cuerpo
        contiene el sintoma del paciente (ASVS V7.4.1). Al log del servidor si va.
      */
      this.logger.error(
        esAgotamientoDelPlazo(causa)
          ? 'El proveedor no respondio dentro del presupuesto de tiempo; se aborto la llamada'
          : 'Fallo la llamada al proveedor del modelo',
        causa instanceof Error ? causa.stack : String(causa),
      );

      /*
        LA CLASIFICACION OCURRE AQUI, ANTES DE TRAGARSE EL DETALLE. Una vez
        convertido en AsistenteNoDisponibleError ya no se puede saber si el fallo
        era un pico pasajero o un defecto permanente, y esa distincion es lo
        unico que decide si reintentar tiene sentido.

        El error transitorio sigue siendo un AsistenteNoDisponibleError, asi que
        para el cliente no cambia nada: si se agotan los intentos, recibe el
        mismo 503 y el mismo mensaje que antes.
      */
      throw esRechazoPorSobrecarga(causa)
        ? new ProveedorSobrecargadoError()
        : new AsistenteNoDisponibleError();
    }

    if (texto === undefined || texto.trim().length === 0) {
      // Ocurre si se corta por maxOutputTokens: no es un fallo del sistema, pero
      // tampoco hay resultado utilizable.
      this.logger.error('El proveedor devolvio una respuesta vacia');
      throw new AsistenteNoDisponibleError();
    }

    return this.parsear(texto);
  }

  /**
   * A diferencia del uso de herramientas, aqui la respuesta llega como TEXTO que
   * dice ser JSON. `responseMimeType` lo hace practicamente seguro, pero
   * "practicamente" no es una garantia: si el parseo falla, falla aqui y no en
   * mitad del dominio con un error incomprensible.
   *
   * La forma del objeto NO se valida aqui: eso lo hace el esquema Zod en el caso
   * de uso, que es quien conoce el dominio. El adaptador solo garantiza que hay
   * un objeto.
   */
  private parsear(texto: string): Record<string, unknown> {
    try {
      const valor: unknown = JSON.parse(texto);

      if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) {
        throw new TypeError('la respuesta no es un objeto JSON');
      }

      return valor as Record<string, unknown>;
    } catch (causa) {
      // El texto crudo NO se registra: puede contener fragmentos del sintoma.
      this.logger.error(
        `El proveedor devolvio algo que no es un objeto JSON: ${
          causa instanceof Error ? causa.message : String(causa)
        }`,
      );
      throw new AsistenteNoDisponibleError();
    }
  }
}

/**
 * Un rechazo del proveedor que merece reintentarse.
 *
 * Extiende `AsistenteNoDisponibleError` a proposito: si los intentos se agotan,
 * el filtro global lo mapea al mismo 503 y el cliente ve el mismo mensaje. La
 * subclase existe solo para que el bucle de reintento sepa distinguir, no para
 * cambiar el contrato HTTP.
 */
class ProveedorSobrecargadoError extends AsistenteNoDisponibleError {}

/**
 * ¿El intento se aborto por agotar su plazo?
 *
 * NO es transitorio a efectos de reintento: si se agoto el plazo, por
 * definicion no queda presupuesto para otro intento. Se distingue solo para que
 * el log diga lo ocurrido — un corte por tiempo y un fallo de red se investigan
 * distinto.
 */
function esAgotamientoDelPlazo(causa: unknown): boolean {
  return (
    causa instanceof Error &&
    (causa.name === 'TimeoutError' || causa.name === 'AbortError')
  );
}

function esTransitorio(causa: unknown): boolean {
  return causa instanceof ProveedorSobrecargadoError;
}

/**
 * Codigos del proveedor que describen una condicion PASAJERA.
 *
 * LA LISTA ES CORTA A PROPOSITO, y es la decision mas importante de todo el
 * reintento. Reintentar un error permanente no lo arregla: lo esconde. El
 * 2026-09-20 el modelo `gemini-2.5-flash` empezo a devolver 404 porque el
 * proveedor lo retiro, y como el sistema traduce cualquier fallo a un 503
 * controlado, un defecto permanente parecio degradacion esperada durante horas.
 * Un reintento ciego habria triplicado el tiempo hasta descubrirlo.
 *
 * Por eso NO entran aqui: 400 (esquema invalido), 401 y 403 (clave mala o sin
 * permiso), 404 (modelo retirado). Todos son defectos que deben doler rapido.
 *
 *   - 429 RESOURCE_EXHAUSTED: cuota o ritmo excedido.
 *   - 503 UNAVAILABLE: el modelo esta saturado. El propio proveedor lo dice —
 *     «Spikes in demand are usually temporary. Please try again later».
 *   - 500 INTERNAL: fallo del lado del proveedor, no de la peticion.
 */
const CODIGOS_TRANSITORIOS = new Set([429, 500, 503]);

/**
 * Decide si el error del SDK describe una sobrecarga pasajera.
 *
 * El SDK expone el detalle de formas distintas segun la version, asi que se
 * miran dos: una propiedad numerica en el error y, si no la hay, el codigo
 * dentro del JSON que el proveedor incrusta en el mensaje. Ante la duda
 * devuelve `false` — no reintentar de mas es el fallo seguro.
 */
function esRechazoPorSobrecarga(causa: unknown): boolean {
  if (typeof causa !== 'object' || causa === null) {
    return false;
  }

  const posible = (causa as { status?: unknown; code?: unknown });
  for (const valor of [posible.status, posible.code]) {
    if (typeof valor === 'number' && CODIGOS_TRANSITORIOS.has(valor)) {
      return true;
    }
  }

  /*
    Ultimo recurso: el mensaje del SDK lleva el cuerpo del proveedor como JSON
    —`{"error":{"code":503,...,"status":"UNAVAILABLE"}}`—. Se extrae el codigo
    con una expresion acotada en vez de parsear el mensaje entero, que no
    siempre es JSON valido de principio a fin.
  */
  const mensaje = causa instanceof Error ? causa.message : '';
  const encontrado = /"code"\s*:\s*(\d{3})/u.exec(mensaje);

  return encontrado !== null && CODIGOS_TRANSITORIOS.has(Number(encontrado[1]));
}

/**
 * Claves de JSON Schema que Gemini NO admite en `responseJsonSchema`.
 *
 * La lista soportada esta documentada en el SDK y es un subconjunto: `type`,
 * `format`, `title`, `description`, `enum`, `items`, `properties`, `required`,
 * `additionalProperties`, `anyOf`, `$ref`, `$defs` y poco mas.
 *
 * Zod emite tres que sobran, y conviene saber cual es la consecuencia de cada
 * una:
 *   - `$schema`: puramente declarativo, no cambia nada al quitarlo.
 *   - `minLength` / `maxLength`: **el proveedor no impone el limite de longitud
 *     del razonamiento**. No es un problema porque quien lo impone de verdad es
 *     el esquema Zod al validar la respuesta, que es donde debe estar: una regla
 *     del dominio no puede depender de que el proveedor la respete.
 */
const CLAVES_NO_SOPORTADAS = new Set([
  '$schema',
  'minLength',
  'maxLength',
  'pattern',
  'const',
  'default',
  'examples',
]);

/**
 * Traduce un JSON Schema estandar al subconjunto que acepta Gemini.
 *
 * Se limpia en vez de reescribir el esquema a mano para Gemini: mantener dos
 * definiciones del mismo contrato —una para Zod y otra para el proveedor— es
 * justo la duplicacion que `contrato-clasificacion.ts` existe para evitar, y se
 * desincronizarian en cuanto alguien añadiera un campo.
 */
export function paraGemini(esquema: Record<string, unknown>): unknown {
  const limpiar = (valor: unknown): unknown => {
    if (Array.isArray(valor)) {
      return valor.map(limpiar);
    }
    if (typeof valor !== 'object' || valor === null) {
      return valor;
    }

    const salida: Record<string, unknown> = {};
    for (const [clave, contenido] of Object.entries(valor)) {
      if (!CLAVES_NO_SOPORTADAS.has(clave)) {
        salida[clave] = limpiar(contenido);
      }
    }
    return salida;
  };

  return limpiar(esquema);
}
