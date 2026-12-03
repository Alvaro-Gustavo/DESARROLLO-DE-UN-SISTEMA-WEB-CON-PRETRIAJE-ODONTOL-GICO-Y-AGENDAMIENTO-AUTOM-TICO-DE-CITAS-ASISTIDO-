import { Inject, Injectable, Logger } from '@nestjs/common';

import { TAMANO_PAGINA_MAXIMO } from '../../../../shared/domain/pagina';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { SalidaDelModeloInvalidaError } from '../../../ia/domain/errors/ia.errors';
import { LLM_PORT, type LlmPort } from '../../../ia/domain/ports/llm.port';
import {
  sanitizarPii,
  type CategoriaPii,
} from '../../../ia/domain/sanitizador-pii';
import {
  HERRAMIENTA_FAQ,
  MAX_TRATAMIENTOS_CONTEXTO,
  esquemaRespuestaFaq,
} from '../../domain/contrato-faq';
import { TipoTratamiento } from '../../domain/entities/tipo-tratamiento.entity';
import {
  DoctorDelCatalogoNoIndicadoError,
  TipoTratamientoNoEncontradoError,
} from '../../domain/errors/tipos-tratamiento.errors';
import {
  SYSTEM_PROMPT_FAQ,
  VERSION_PROMPT_FAQ,
} from '../../domain/prompt-faq';
import {
  TIPO_TRATAMIENTO_REPOSITORY,
  TipoTratamientoRepositoryPort,
} from '../../domain/ports/tipo-tratamiento.repository.port';
import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { puedeConsultarFaq } from '../visibilidad';

export interface PeticionFaq {
  readonly pregunta: string;
  /** Catalogo de que odontologo. Opcional solo si quien pregunta ES un odontologo. */
  readonly doctorId?: string;
}

export interface RespuestaFaq {
  readonly hayRespuesta: boolean;
  readonly respuesta: string;
  /** Entidades REALES del catalogo. Sus precios no pasaron por el modelo. */
  readonly tratamientos: readonly TipoTratamiento[];
  /** Catalogo de que doctor se consulto. */
  readonly doctorId: string;
  /** Lineas del catalogo que se le pasaron al modelo. Para interpretar el resultado. */
  readonly tratamientosEnContexto: number;
  /** Indices que el modelo devolvio fuera del rango del catalogo. */
  readonly indicesDescartados: readonly number[];
  readonly modelo: string;
  readonly versionPrompt: string;
  readonly redacciones: Readonly<Record<CategoriaPii, number>>;
}

/**
 * FAQ de tratamientos (Modulo 6, funcion 4). RAG simple sobre el catalogo.
 *
 * LOS TRES PASOS, Y DONDE ESTA LA PARTE DIFICIL
 *
 *   RECUPERAR  — el catalogo ACTIVO de UN odontologo concreto.
 *   AUMENTAR   — se inyecta numerado junto a la pregunta, como contexto acotado.
 *   GENERAR    — el modelo SELECCIONA lineas; no redacta cifras.
 *
 * La parte dificil es la tercera, y se resolvio quitandosela al modelo. Ver la
 * nota de cabecera de `contrato-faq.ts`: un modelo que escribe un precio lo
 * genera aunque lo tenga delante, y un digito cambiado convierte esto en una
 * oferta comercial falsa emitida por la clinica. Aqui devuelve indices, y los
 * importes los pone este caso de uso leyendo las entidades que vinieron de la
 * base de datos.
 *
 * POR QUE EL CATALOGO ES DE UN SOLO DOCTOR
 *
 * Porque `@@unique([doctorId, nombre])` significa que "¿cuanto cuesta una
 * endodoncia?" NO tiene una respuesta: tiene tantas como odontologos la ofrezcan,
 * y son distintas a proposito. Mezclar los tres catalogos en un contexto comun
 * produciria respuestas que promedian o eligen arbitrariamente, y el paciente
 * recibiria un precio que nadie cobra. Acotar a un doctor no es una restriccion
 * del RAG: es la unica forma de que la pregunta tenga respuesta.
 */
@Injectable()
export class ResponderFaqTratamientosUseCase {
  private readonly logger = new Logger(ResponderFaqTratamientosUseCase.name);

  constructor(
    @Inject(LLM_PORT) private readonly llm: LlmPort,
    @Inject(TIPO_TRATAMIENTO_REPOSITORY)
    private readonly tipos: TipoTratamientoRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
  ) {}

  async ejecutar(
    peticion: PeticionFaq,
    solicitante: Solicitante,
  ): Promise<RespuestaFaq> {
    /*
      PREDICADO PROPIO, NO EL DEL CATALOGO (`puedeConsultarFaq`).

      La FAQ es mas restrictiva que el listado: el paciente lee el catalogo desde
      la fase 4, pero no invoca el modelo. Cada llamada cuesta dinero y la pregunta
      entra en el contexto del LLM. Ver el razonamiento en `visibilidad.ts`.

      404 y no 403, como el resto de lecturas del catalogo: el recurso no existe
      para quien no puede usarlo.
    */
    if (!puedeConsultarFaq(solicitante)) {
      throw new TipoTratamientoNoEncontradoError();
    }

    const doctorId = await this.resolverDoctor(peticion.doctorId, solicitante);

    // ---------- RECUPERAR ----------
    const catalogo = await this.recuperarCatalogoActivo(doctorId);

    /*
      SIN CATALOGO NO SE LLAMA AL MODELO. Un contexto vacio solo puede producir
      una respuesta inventada o una negativa, y la negativa la sabemos dar aqui
      gratis. Es el unico atajo del Modulo 6 que ahorra dinero sin perder nada.
    */
    if (catalogo.length === 0) {
      return {
        hayRespuesta: false,
        respuesta:
          'Este odontologo todavia no tiene tratamientos publicados en su catalogo. Consulte en recepcion.',
        tratamientos: [],
        doctorId,
        tratamientosEnContexto: 0,
        indicesDescartados: [],
        modelo: this.llm.identificadorModelo,
        versionPrompt: VERSION_PROMPT_FAQ,
        redacciones: SIN_REDACCIONES,
      };
    }

    // ---------- AUMENTAR ----------
    const respuesta = await this.llm.completarEstructurado({
      sistema: SYSTEM_PROMPT_FAQ,
      // Texto CRUDO: el gateway sanitiza. El catalogo no lleva datos de
      // paciente —son nombres de tratamiento, precios y duraciones—, pero la
      // PREGUNTA si puede, y por eso viaja por la misma via que todo lo demas.
      textoUsuario: this.componerContexto(catalogo, peticion.pregunta),
      herramienta: HERRAMIENTA_FAQ,
    });

    // ---------- GENERAR, ya validado ----------
    const salida = this.validarForma(respuesta.datos);
    const { tratamientos, indicesDescartados } = this.resolverIndices(
      salida.indicesRelevantes,
      catalogo,
    );

    const texto = this.limpiar(salida.respuesta);

    return {
      /*
        Si el modelo dijo que si pero no selecciono nada utilizable, no hay
        respuesta. La coherencia se decide aqui y no se le pregunta al modelo:
        una afirmacion sin tratamientos detras es exactamente la respuesta
        plausible y vacia que esta funcion existe para evitar.
      */
      hayRespuesta: salida.hayRespuesta && tratamientos.length > 0,
      respuesta: texto,
      tratamientos,
      doctorId,
      tratamientosEnContexto: catalogo.length,
      indicesDescartados,
      modelo: respuesta.modelo,
      versionPrompt: VERSION_PROMPT_FAQ,
      redacciones: respuesta.redacciones,
    };
  }

  /**
   * De quien es el catalogo que se consulta.
   *
   * Un ODONTOLOGO que no indica doctor pregunta por el SUYO, que es lo unico que
   * tiene sentido por defecto. Recepcion y administracion tienen que decir de
   * quien: no hay un catalogo "de la clinica" del que tirar, y elegir uno por
   * ellos seria inventar la respuesta antes de empezar.
   */
  private async resolverDoctor(
    indicado: string | undefined,
    solicitante: Solicitante,
  ): Promise<string> {
    if (indicado !== undefined) {
      return indicado;
    }

    if (solicitante.rol === RolUsuario.ODONTOLOGO) {
      const propio = await this.perfiles.resolverDoctorIdPorUsuario(
        solicitante.usuarioId,
      );
      if (propio !== null) {
        return propio;
      }
    }

    throw new DoctorDelCatalogoNoIndicadoError();
  }

  /**
   * Solo tratamientos ACTIVOS: el catalogo retirado no se oferta, y responder
   * con el prometeria algo que la clinica ya no hace.
   *
   * Se pide una pagina acotada en vez del catalogo entero. El techo del contexto
   * no es una optimizacion: cada linea son tokens facturados, y un catalogo sin
   * limite convertiria una pregunta en una factura imprevisible.
   */
  private async recuperarCatalogoActivo(
    doctorId: string,
  ): Promise<readonly TipoTratamiento[]> {
    const pagina = await this.tipos.listar({
      doctorId,
      activo: true,
      pagina: 1,
      tamanoPagina: Math.min(MAX_TRATAMIENTOS_CONTEXTO, TAMANO_PAGINA_MAXIMO),
    });

    if (pagina.total > pagina.items.length) {
      // Se declara en vez de truncar en silencio: quien lea el log sabe que la
      // respuesta se construyo sobre una parte del catalogo.
      this.logger.warn(
        `El catalogo del doctor tiene ${pagina.total} tratamientos activos y solo se enviaron ${pagina.items.length} como contexto`,
      );
    }

    return pagina.items;
  }

  /**
   * El contexto acotado, numerado.
   *
   * Los precios van en la cadena decimal exacta del VO `Dinero` —centavos
   * enteros, nunca flotantes—, de modo que lo que el modelo lee coincide con lo
   * que hay en la base. Aunque el modelo no vaya a reproducirlos, leerlos mal le
   * haria seleccionar mal: "el mas barato" depende de esas cifras.
   */
  private componerContexto(
    catalogo: readonly TipoTratamiento[],
    pregunta: string,
  ): string {
    const lineas = catalogo
      .map(
        (t, indice) =>
          `${indice}. ${t.nombre.valor} — precio ${t.precioBase.aCadenaDecimal()} Bs — duracion ${t.duracion.minutos} minutos`,
      )
      .join('\n');

    return `CATALOGO DEL ODONTOLOGO:\n${lineas}\n\nPREGUNTA:\n${pregunta}`;
  }

  /** Primera puerta: la forma. Ver la homologa de ExtraerDocumentacionClinica. */
  private validarForma(datos: unknown) {
    const resultado = esquemaRespuestaFaq.safeParse(datos);

    if (!resultado.success) {
      this.logger.warn(
        `Salida de la FAQ rechazada por el dominio: ${resultado.error.issues
          .map((issue) => `${issue.path.join('.')} ${issue.code}`)
          .join('; ')}`,
      );

      throw new SalidaDelModeloInvalidaError(
        'la respuesta sobre el catalogo no tiene la forma esperada',
      );
    }

    return resultado.data;
  }

  /**
   * Segunda puerta: los indices contra el catalogo REAL.
   *
   * Un indice fuera de rango es la forma que tiene este contrato de alucinar, y
   * se trata como una pieza dental inexistente: se descarta y se informa, nunca
   * se corrige. Ajustar 7 a 6 porque "casi cabe" devolveria al paciente el precio
   * de un tratamiento distinto del que pregunto.
   *
   * Se descartan tambien los repetidos: el mismo tratamiento dos veces no aporta
   * nada y desordena la respuesta.
   */
  private resolverIndices(
    indices: readonly number[],
    catalogo: readonly TipoTratamiento[],
  ): {
    tratamientos: readonly TipoTratamiento[];
    indicesDescartados: readonly number[];
  } {
    const tratamientos: TipoTratamiento[] = [];
    const indicesDescartados: number[] = [];
    const vistos = new Set<number>();

    for (const indice of indices) {
      if (indice < 0 || indice >= catalogo.length) {
        indicesDescartados.push(indice);
        continue;
      }
      if (vistos.has(indice)) {
        continue;
      }
      vistos.add(indice);
      tratamientos.push(catalogo[indice]);
    }

    if (indicesDescartados.length > 0) {
      this.logger.warn(
        `El modelo selecciono ${indicesDescartados.length} indice(s) fuera del catalogo; se descartaron`,
      );
    }

    return { tratamientos, indicesDescartados };
  }

  /**
   * Re-sanitiza el texto del modelo antes de devolverlo.
   *
   * A diferencia de triaje y documentacion, esta respuesta NO se persiste, asi
   * que el dano de un dato identificable seria menor. Se hace igual: el texto
   * puede acabar leido por telefono a un tercero, y la garantia del Modulo 6 es
   * que ningun texto generado sale sin pasar por aqui.
   */
  private limpiar(texto: string): string {
    const saneado = sanitizarPii(texto);

    if (saneado.huboRedacciones) {
      this.logger.warn(
        'La respuesta de la FAQ contenia datos identificables; se redactaron',
      );
    }

    return saneado.texto;
  }
}

const SIN_REDACCIONES: Readonly<Record<CategoriaPii, number>> = {
  EMAIL: 0,
  TELEFONO: 0,
  DOCUMENTO: 0,
  URL: 0,
  FECHA: 0,
};
