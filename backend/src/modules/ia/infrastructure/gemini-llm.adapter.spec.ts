import { Logger } from '@nestjs/common';

import { AsistenteNoDisponibleError } from '../domain/errors/ia.errors';
import type { EsquemaHerramienta } from '../domain/ports/llm.port';
import { GeminiLlmAdapter, paraGemini } from './gemini-llm.adapter';

/**
 * La garantia principal que se prueba aqui es la misma que se probaba con el
 * proveedor anterior: **nada sale del sistema sin pasar por el sanitizador**.
 *
 * Que estas pruebas sean casi identicas a las del adaptador que sustituyen no es
 * redundancia, es la comprobacion de que el contrato del puerto se mantuvo al
 * cambiar de proveedor.
 *
 * Se sustituye el cliente del SDK para no llamar a la API real: una prueba
 * unitaria no debe depender de la red, de una clave, ni costar dinero.
 */
describe('GeminiLlmAdapter', () => {
  const HERRAMIENTA: EsquemaHerramienta = {
    nombre: 'registrar_triaje',
    descripcion: 'prueba',
    esquemaEntrada: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        urgencia: { type: 'string', enum: ['BAJA', 'ALTA'] },
        razonamientoOrientativo: {
          type: 'string',
          minLength: 1,
          maxLength: 400,
        },
      },
      required: ['urgencia', 'razonamientoOrientativo'],
      additionalProperties: false,
    },
  };

  const SALIDA = JSON.stringify({
    urgencia: 'ALTA',
    razonamientoOrientativo: 'Conviene valoracion prioritaria.',
  });

  let enviado: Record<string, unknown> | undefined;

  /** Instala un doble del cliente del SDK dentro del adaptador. */
  function adaptadorCon(
    respuesta: unknown,
    opciones: { lanza?: boolean } = {},
  ): GeminiLlmAdapter {
    const adaptador = new GeminiLlmAdapter('clave-de-prueba', 'gemini-2.5-flash');

    (adaptador as unknown as { cliente: unknown }).cliente = {
      models: {
        generateContent: (args: Record<string, unknown>) => {
          enviado = args;
          return opciones.lanza === true
            ? Promise.reject(new Error('429 desde generativelanguage.googleapis.com'))
            : Promise.resolve(respuesta);
        },
      },
    };

    return adaptador;
  }

  const respuestaValida = { text: SALIDA };

  beforeEach(() => {
    enviado = undefined;
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('SANITIZA antes de enviar: la PII no cruza la frontera del sistema', async () => {
    await adaptadorCon(respuestaValida).completarEstructurado({
      sistema: 'eres un asistente',
      textoUsuario:
        'soy Juan, me duele la muela, llamame al 71234567 o a juan@correo.test',
      herramienta: HERRAMIENTA,
    });

    const enviadoAlModelo = String(enviado?.contents ?? '');

    expect(enviadoAlModelo).not.toContain('71234567');
    expect(enviadoAlModelo).not.toContain('juan@correo.test');
    expect(enviadoAlModelo).toContain('[TELEFONO]');
    expect(enviadoAlModelo).toContain('[CORREO]');
    // El sintoma, que es lo unico que el clasificador necesita, sigue intacto.
    expect(enviadoAlModelo).toContain('me duele la muela');
  });

  it('devuelve el recuento de lo redactado, no lo redactado', async () => {
    const r = await adaptadorCon(respuestaValida).completarEstructurado({
      sistema: 's',
      textoUsuario: 'escribeme a a@b.test',
      herramienta: HERRAMIENTA,
    });

    expect(r.redacciones.EMAIL).toBe(1);
    expect(r.huboRedacciones).toBe(true);
    expect(JSON.stringify(r)).not.toContain('a@b.test');
  });

  it('pide salida estructurada, determinista y sin razonamiento facturable', async () => {
    await adaptadorCon(respuestaValida).completarEstructurado({
      sistema: 'eres un asistente',
      textoUsuario: 'me duele una muela desde ayer',
      herramienta: HERRAMIENTA,
    });

    const config = (enviado?.config ?? {}) as Record<string, unknown>;

    // Sin mime type, `responseJsonSchema` se ignora y vuelve prosa.
    expect(config.responseMimeType).toBe('application/json');
    expect(config.systemInstruction).toBe('eres un asistente');
    // Temperatura 0: si el mismo sintoma diera urgencias distintas entre
    // llamadas, la evaluacion mediria ruido y no al clasificador.
    expect(config.temperature).toBe(0);
    expect(config.thinkingConfig).toEqual({ thinkingBudget: 0 });
  });

  it('guarda el modelo configurado, que es por el que se agrupa la evaluacion', async () => {
    const r = await adaptadorCon(respuestaValida).completarEstructurado({
      sistema: 's',
      textoUsuario: 'me duele una muela desde ayer',
      herramienta: HERRAMIENTA,
    });

    expect(r.modelo).toBe('gemini-2.5-flash');
    expect(enviado?.model).toBe('gemini-2.5-flash');
  });

  describe('traduccion del esquema al dialecto de Gemini', () => {
    it('retira las claves que el proveedor no admite', () => {
      const limpio = paraGemini(
        HERRAMIENTA.esquemaEntrada,
      ) as Record<string, unknown>;
      const propiedades = limpio.properties as Record<
        string,
        Record<string, unknown>
      >;

      expect(limpio.$schema).toBeUndefined();
      expect(propiedades.razonamientoOrientativo.minLength).toBeUndefined();
      expect(propiedades.razonamientoOrientativo.maxLength).toBeUndefined();
    });

    it('conserva lo que da forma al contrato', () => {
      const limpio = paraGemini(
        HERRAMIENTA.esquemaEntrada,
      ) as Record<string, unknown>;
      const propiedades = limpio.properties as Record<
        string,
        Record<string, unknown>
      >;

      // El enum es la mitigacion de ASVS V13.2.1: sin el, el modelo podria
      // devolver texto libre donde debe ir una categoria.
      expect(propiedades.urgencia.enum).toEqual(['BAJA', 'ALTA']);
      expect(limpio.required).toEqual(['urgencia', 'razonamientoOrientativo']);
      expect(limpio.additionalProperties).toBe(false);
    });

    it('no muta el esquema original', () => {
      // El mismo objeto lo comparte el validador Zod del dominio; mutarlo aqui
      // cambiaria la validacion de la respuesta.
      paraGemini(HERRAMIENTA.esquemaEntrada);

      expect(HERRAMIENTA.esquemaEntrada.$schema).toBeDefined();
    });
  });

  describe('degradacion', () => {
    it('traduce el fallo del proveedor sin filtrar su detalle', async () => {
      const caso = adaptadorCon(null, { lanza: true }).completarEstructurado({
        sistema: 's',
        textoUsuario: 'me duele una muela desde ayer',
        herramienta: HERRAMIENTA,
      });

      // El error del SDK puede llevar la URL del proveedor y fragmentos del
      // cuerpo enviado, que contiene el sintoma del paciente (ASVS V7.4.1).
      await expect(caso).rejects.toThrow(AsistenteNoDisponibleError);
      await expect(caso).rejects.not.toThrow(/googleapis/);
    });

    it('distingue un bloqueo por filtros de seguridad de un fallo de red', async () => {
      // En este dominio no es hipotetico: un sintoma legitimo puede mencionar
      // hemorragia o traumatismo.
      const caso = adaptadorCon({
        promptFeedback: { blockReason: 'SAFETY' },
        text: undefined,
      }).completarEstructurado({
        sistema: 's',
        textoUsuario: 'sangrado abundante tras un golpe',
        herramienta: HERRAMIENTA,
      });

      await expect(caso).rejects.toThrow(AsistenteNoDisponibleError);
    });

    it('falla si la respuesta viene vacia', async () => {
      // Pasa al cortarse por maxOutputTokens: no hay resultado utilizable.
      const caso = adaptadorCon({ text: '' }).completarEstructurado({
        sistema: 's',
        textoUsuario: 'me duele una muela desde ayer',
        herramienta: HERRAMIENTA,
      });

      await expect(caso).rejects.toThrow(AsistenteNoDisponibleError);
    });

    it('falla si el texto no es un objeto JSON', async () => {
      // `responseMimeType` lo hace casi seguro, y "casi" no es una garantia.
      const caso = adaptadorCon({
        text: 'Claro, aqui tienes: {no es json}',
      }).completarEstructurado({
        sistema: 's',
        textoUsuario: 'me duele una muela desde ayer',
        herramienta: HERRAMIENTA,
      });

      await expect(caso).rejects.toThrow(AsistenteNoDisponibleError);
    });

    it('rechaza un array aunque sea JSON valido', async () => {
      const caso = adaptadorCon({ text: '[1,2,3]' }).completarEstructurado({
        sistema: 's',
        textoUsuario: 'me duele una muela desde ayer',
        herramienta: HERRAMIENTA,
      });

      await expect(caso).rejects.toThrow(AsistenteNoDisponibleError);
    });
  });

  /**
   * Reintento ante sobrecarga del proveedor.
   *
   * Motivado por un fallo real: el 2026-09-21, con el sistema corriendo en vivo,
   * `POST /documentacion-clinica/extraer` fallo tres veces seguidas con
   * `{"error":{"code":503,...,"status":"UNAVAILABLE"}}` mientras el modelo
   * respondia 6 de 6 llamadas medido aparte. Era un pico pasajero que mataba la
   * peticion entera porque el adaptador no reintentaba.
   *
   * LO QUE MAS IMPORTA PROBAR AQUI NO ES QUE REINTENTE, sino que **NO** reintente
   * lo permanente: un 404 reintentado tres veces es un defecto tardando el triple
   * en descubrirse, que es justo lo que paso con `gemini-2.5-flash`.
   */
  describe('sobrecarga del proveedor', () => {
    /** Doble que falla las primeras `fallos` veces y luego responde bien. */
    function adaptadorQueFalla(
      error: unknown,
      fallos: number,
    ): { adaptador: GeminiLlmAdapter; llamadas: () => number } {
      const adaptador = new GeminiLlmAdapter('clave-de-prueba', 'modelo-x');
      let llamadas = 0;

      (adaptador as unknown as { cliente: unknown }).cliente = {
        models: {
          generateContent: () => {
            llamadas += 1;
            return llamadas <= fallos
              ? Promise.reject(error)
              : Promise.resolve({ text: SALIDA });
          },
        },
      };

      return { adaptador, llamadas: () => llamadas };
    }

    const peticion = {
      sistema: 's',
      textoUsuario: 'me duele una muela desde ayer',
      herramienta: HERRAMIENTA,
    };

    // El cuerpo exacto que devolvio el proveedor en el fallo real.
    const error503 = new Error(
      '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}',
    );

    beforeEach(() => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });

    it('reintenta un 503 y termina devolviendo la respuesta', async () => {
      const { adaptador, llamadas } = adaptadorQueFalla(error503, 1);

      const r = await adaptador.completarEstructurado(peticion);

      expect(r.datos).toEqual({
        urgencia: 'ALTA',
        razonamientoOrientativo: 'Conviene valoracion prioritaria.',
      });
      expect(llamadas()).toBe(2);
    });

    it('se rinde tras tres intentos y degrada como siempre', async () => {
      const { adaptador, llamadas } = adaptadorQueFalla(error503, 99);

      await expect(adaptador.completarEstructurado(peticion)).rejects.toThrow(
        AsistenteNoDisponibleError,
      );
      // Tres INTENTOS en total, no tres reintentos sobre el primero.
      expect(llamadas()).toBe(3);
    });

    it.each([
      ['400 esquema invalido', 400],
      ['401 clave invalida', 401],
      ['403 sin permiso', 403],
      ['404 modelo retirado', 404],
    ])(
      'NO reintenta un %s: un defecto permanente debe doler rapido',
      async (_nombre, codigo) => {
        const { adaptador, llamadas } = adaptadorQueFalla(
          new Error(`{"error":{"code":${codigo},"status":"X"}}`),
          99,
        );

        await expect(adaptador.completarEstructurado(peticion)).rejects.toThrow(
          AsistenteNoDisponibleError,
        );
        expect(llamadas()).toBe(1);
      },
    );

    it('NO reintenta un bloqueo por filtros de seguridad: es determinista', async () => {
      const adaptador = new GeminiLlmAdapter('clave-de-prueba', 'modelo-x');
      let llamadas = 0;

      (adaptador as unknown as { cliente: unknown }).cliente = {
        models: {
          generateContent: () => {
            llamadas += 1;
            return Promise.resolve({ promptFeedback: { blockReason: 'SAFETY' } });
          },
        },
      };

      await expect(adaptador.completarEstructurado(peticion)).rejects.toThrow(
        AsistenteNoDisponibleError,
      );
      // Repetir la misma peticion daria el mismo bloqueo y costaria dinero.
      expect(llamadas).toBe(1);
    });

    it('la cadena de reintentos cabe en el keep-alive de 65 s del proxy', () => {
      const clase = GeminiLlmAdapter as unknown as {
        PRESUPUESTO_TOTAL_MS: number;
      };

      /*
        Atadura explicita con `main.ts`. Si alguien subiera el presupuesto por
        encima del keep-alive, el proxy de Next cortaria la conexion con
        ECONNRESET y volveria el 500 opaco que se corrigio el 2026-09-21. Esta
        prueba existe para que ese cambio no pase inadvertido.
      */
      expect(clase.PRESUPUESTO_TOTAL_MS).toBeLessThan(65_000);
    });

    it('cada intento lleva un plazo: un intento lento no atraviesa el presupuesto', async () => {
      /*
        Regresion del 2026-10-07. El presupuesto solo se consultaba DESPUES de
        que el intento volviera, y una llamada real de 61 s lo atraveso entera.
        Ahora el intento se aborta al agotar lo que queda.
      */
      const adaptador = new GeminiLlmAdapter('clave-de-prueba', 'modelo-x');
      let senal: AbortSignal | undefined;

      (adaptador as unknown as { cliente: unknown }).cliente = {
        models: {
          generateContent: (args: { config: { abortSignal?: AbortSignal } }) => {
            senal = args.config.abortSignal;
            return Promise.resolve({ text: SALIDA });
          },
        },
      };

      await adaptador.completarEstructurado(peticion);

      expect(senal).toBeInstanceOf(AbortSignal);
      expect(senal?.aborted).toBe(false);
    });

    it('un intento abortado por plazo degrada a 503 y NO se reintenta', async () => {
      const plazoAgotado = new Error('The operation was aborted due to timeout');
      plazoAgotado.name = 'TimeoutError';
      const { adaptador, llamadas } = adaptadorQueFalla(plazoAgotado, 99);

      await expect(adaptador.completarEstructurado(peticion)).rejects.toThrow(
        AsistenteNoDisponibleError,
      );
      // Si se agoto el plazo, por definicion no queda presupuesto para otro.
      expect(llamadas()).toBe(1);
    });
  });

  describe('transcripcion de audio', () => {
    const AUDIO = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02, 0x03]);

    const peticionDeAudio = {
      sistema: 'transcribe',
      audio: AUDIO,
      mime: 'audio/webm',
      herramienta: HERRAMIENTA,
      maxTokens: 2048,
    };

    it('envia el audio INLINE en base64 con el tipo que fijo el dominio', async () => {
      await adaptadorCon({
        text: JSON.stringify({ transcripcion: 'La pieza 36.' }),
      }).transcribirAudio(peticionDeAudio);

      const contenido = enviado?.contents as Array<{
        parts: Array<{ inlineData: { mimeType: string; data: string } }>;
      }>;
      const parte = contenido[0].parts[0].inlineData;

      // Inline y no por la API de archivos: esta lo dejaria almacenado en el
      // proveedor, y el audio no debe sobrevivir a la peticion.
      expect(parte.mimeType).toBe('audio/webm');
      expect(Buffer.from(parte.data, 'base64')).toEqual(Buffer.from(AUDIO));
    });

    it('comparte la politica de salida del texto: JSON, temperatura 0, techo de tokens', async () => {
      await adaptadorCon({
        text: JSON.stringify({ transcripcion: 'x' }),
      }).transcribirAudio(peticionDeAudio);

      const config = (enviado?.config ?? {}) as Record<string, unknown>;

      expect(config.responseMimeType).toBe('application/json');
      expect(config.temperature).toBe(0);
      expect(config.maxOutputTokens).toBe(2048);
      expect(config.abortSignal).toBeInstanceOf(AbortSignal);
    });

    it('devuelve los datos sin validar y el modelo, sin recuento de redacciones', async () => {
      const r = await adaptadorCon({
        text: JSON.stringify({ transcripcion: 'La pieza 36.' }),
      }).transcribirAudio(peticionDeAudio);

      // Sin `redacciones`: afirmar «cero redacciones» sobre un audio que no se
      // pudo sanitizar seria una mentira con forma de dato.
      expect(r).toEqual({
        datos: { transcripcion: 'La pieza 36.' },
        modelo: 'gemini-2.5-flash',
      });
    });

    it('degrada a 503 como el texto si el proveedor falla', async () => {
      await expect(
        adaptadorCon({}, { lanza: true }).transcribirAudio(peticionDeAudio),
      ).rejects.toThrow(AsistenteNoDisponibleError);
    });
  });
});
