import { Logger } from '@nestjs/common';

import type { PerfilPacientePort } from '../../../../shared/domain/ports/perfil-paciente.port';
import type { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { SalidaDelModeloInvalidaError } from '../../../ia/domain/errors/ia.errors';
import type {
  LlmPort,
  PeticionEstructurada,
  RespuestaEstructurada,
} from '../../../ia/domain/ports/llm.port';
import { MAX_RAZONAMIENTO } from '../../domain/contrato-clasificacion';
import { SYSTEM_PROMPT_TRIAJE } from '../../domain/prompt-triaje';
import type {
  DatosNuevaSesionTriaje,
  SesionTriaje,
  TriajeRepositoryPort,
} from '../../domain/ports/triaje.repository.port';
import {
  AtribucionDeTriajeNoPermitidaError,
  SolicitanteSinFichaDePacienteError,
} from '../../domain/errors/triaje.errors';
import { ClasificarTriajeUseCase } from './clasificar-triaje.use-case';

/**
 * Lo que se prueba aqui es la frontera: que la salida del modelo se valide con
 * el mismo rigor que una entrada humana, y que nada invalido llegue a una tabla
 * que despues no se puede corregir.
 *
 * El LLM se sustituye por un doble EXPLICITO. No se usa el adaptador real ni
 * uno que "simule bien": una prueba que dependiera de lo que conteste un modelo
 * seria no determinista, y una que aceptara cualquier cosa no probaria nada.
 */
describe('ClasificarTriajeUseCase', () => {
  let peticionEnviada: PeticionEstructurada | undefined;
  let persistido: DatosNuevaSesionTriaje | undefined;

  const SALIDA_VALIDA = {
    urgencia: 'ALTA',
    especialidadSugerida: 'ENDODONCIA',
    razonamientoOrientativo:
      'El dolor agudo persistente sugiere valoracion prioritaria. Es orientativo y no sustituye al odontologo.',
  };

  function llmQueDevuelve(datos: unknown): LlmPort {
    return {
      identificadorModelo: 'modelo-de-prueba',
      completarEstructurado: (p): Promise<RespuestaEstructurada> => {
        peticionEnviada = p;
        return Promise.resolve({
          datos: datos as Record<string, unknown>,
          modelo: 'claude-opus-5',
          redacciones: { EMAIL: 1, TELEFONO: 0, DOCUMENTO: 0, URL: 0, FECHA: 0 },
          huboRedacciones: true,
        });
      },
    };
  }

  const repositorio: TriajeRepositoryPort = {
    crear: (datos): Promise<SesionTriaje> => {
      persistido = datos;
      return Promise.resolve({
        id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
        pacienteId: datos.pacienteId ?? null,
        clasificacion: datos.clasificacion,
        creadoEn: new Date('2026-09-19T00:00:00.000Z'),
      });
    },
    buscarPorId: () => Promise.resolve(null),
  };

  /** Ficha del paciente de prueba, la que el token resolveria. */
  const FICHA_PROPIA = 'b1f0c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

  /** Ficha de OTRA persona: con la que se intenta la atribucion ajena. */
  const FICHA_AJENA = 'c2e1d4b5-6f70-4b8c-9dae-1f2a3b4c5d6e';

  const RECEPCION: Solicitante = {
    usuarioId: '11111111-1111-4111-8111-111111111111',
    rol: RolUsuario.RECEPCIONISTA,
  };

  const PACIENTE: Solicitante = {
    usuarioId: '22222222-2222-4222-8222-222222222222',
    rol: RolUsuario.PACIENTE,
  };

  /**
   * Doble del resolutor de ficha.
   *
   * Se parametriza con lo que debe devolver para poder probar los dos estados
   * reales de una cuenta con rol PACIENTE: con ficha y sin ella. `null` no es un
   * fallo del adaptador, es la distincion ROL / PERFIL.
   */
  function perfilQueResuelve(pacienteId: string | null): PerfilPacientePort {
    return {
      resolverPacienteIdPorUsuario: () => Promise.resolve(pacienteId),
    };
  }

  function casoDeUso(
    datosDelModelo: unknown,
    perfil: PerfilPacientePort = perfilQueResuelve(FICHA_PROPIA),
  ): ClasificarTriajeUseCase {
    return new ClasificarTriajeUseCase(
      llmQueDevuelve(datosDelModelo),
      repositorio,
      perfil,
    );
  }

  /**
   * Lanza si la promesa RESUELVE, y devuelve el error si rechaza.
   *
   * Existe porque un `await expect(...).rejects` sobre una promesa que resuelve
   * falla con un mensaje poco claro, y porque varias pruebas de abajo necesitan
   * INSPECCIONAR el error —no solo su tipo— para comprobar que el mensaje es el
   * que el paciente debe leer.
   */
  async function errorAlEjecutar(promesa: Promise<unknown>): Promise<unknown> {
    try {
      await promesa;
    } catch (error: unknown) {
      return error;
    }
    throw new Error('Se esperaba un rechazo y la promesa resolvio');
  }

  beforeEach(() => {
    peticionEnviada = undefined;
    persistido = undefined;
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('camino feliz', () => {
    it('clasifica y persiste con la procedencia del modelo', async () => {
      const sesion = await casoDeUso(SALIDA_VALIDA).ejecutar(
        { descripcion: 'me duele mucho una muela desde anoche y no puedo dormir' },
        RECEPCION,
      );

      expect(sesion.clasificacion.urgencia).toBe('ALTA');
      expect(sesion.clasificacion.especialidadSugerida).toBe('ENDODONCIA');

      // Sin modelo ni version de prompt, resultados de versiones distintas se
      // agregarian juntos y la evaluacion dejaria de significar algo.
      expect(persistido?.modelo).toBe('claude-opus-5');
      expect(persistido?.versionPrompt).toBe('triaje-v1');
    });

    it('envia el prompt de sistema y el texto SIN sanitizar', async () => {
      // La sanitizacion es responsabilidad del gateway, que es el unico punto
      // por el que sale texto del sistema. Si el caso de uso sanitizara tambien,
      // daria a entender que cada consumidor puede elegir si hacerlo.
      await casoDeUso(SALIDA_VALIDA).ejecutar(
        { descripcion: 'me duele, escribeme a ana@test.com' },
        RECEPCION,
      );

      expect(peticionEnviada?.sistema).toBe(SYSTEM_PROMPT_TRIAJE);
      expect(peticionEnviada?.textoUsuario).toContain('ana@test.com');
    });

    it('guarda el recuento de redacciones, nunca el valor redactado', async () => {
      await casoDeUso(SALIDA_VALIDA).ejecutar({ descripcion: 'dolor de muela' }, RECEPCION);

      expect(persistido?.redacciones).toEqual({
        EMAIL: 1,
        TELEFONO: 0,
        DOCUMENTO: 0,
        URL: 0,
        FECHA: 0,
      });
    });

    it('acepta que no haya paciente: el triaje precede al registro', async () => {
      const sesion = await casoDeUso(SALIDA_VALIDA).ejecutar(
        { descripcion: 'quiero una limpieza dental de rutina' },
        RECEPCION,
      );

      expect(sesion.pacienteId).toBeNull();
    });
  });

  describe('la salida del modelo se valida como una entrada humana', () => {
    it('rechaza una especialidad fuera del vocabulario', async () => {
      // Es el caso que justifica todo el diseño: si el modelo inventa un valor,
      // se rechaza en la frontera igual que NumeroPieza rechaza la pieza 29.
      const caso = casoDeUso({
        ...SALIDA_VALIDA,
        especialidadSugerida: 'IMPLANTOLOGIA_AVANZADA',
      });

      await expect(caso.ejecutar({ descripcion: 'dolor' }, RECEPCION)).rejects.toThrow(
        SalidaDelModeloInvalidaError,
      );
      expect(persistido).toBeUndefined();
    });

    it('rechaza una urgencia fuera del enum', async () => {
      const caso = casoDeUso({ ...SALIDA_VALIDA, urgencia: 'CRITICA' });

      await expect(caso.ejecutar({ descripcion: 'dolor' }, RECEPCION)).rejects.toThrow(
        SalidaDelModeloInvalidaError,
      );
    });

    it('rechaza un razonamiento mas largo que el techo', async () => {
      // Un razonamiento largo deja de ser orientacion y parece un informe
      // clinico, que es justo lo que el limite del sistema prohibe.
      const caso = casoDeUso({
        ...SALIDA_VALIDA,
        razonamientoOrientativo: 'x'.repeat(MAX_RAZONAMIENTO + 1),
      });

      await expect(caso.ejecutar({ descripcion: 'dolor' }, RECEPCION)).rejects.toThrow(
        SalidaDelModeloInvalidaError,
      );
    });

    it('rechaza campos que nadie declaro', async () => {
      // `.strict()`, el equivalente de forbidNonWhitelisted para la salida: un
      // campo no declarado no se guarda "por si acaso".
      const caso = casoDeUso({
        ...SALIDA_VALIDA,
        diagnosticoProbable: 'pulpitis irreversible',
      });

      await expect(caso.ejecutar({ descripcion: 'dolor' }, RECEPCION)).rejects.toThrow(
        SalidaDelModeloInvalidaError,
      );
    });

    it('rechaza una respuesta vacia o sin forma', async () => {
      await expect(
        casoDeUso({}).ejecutar({ descripcion: 'dolor de muela' }, RECEPCION),
      ).rejects.toThrow(SalidaDelModeloInvalidaError);
    });

    it('el error que sale al cliente no repite lo que devolvio el modelo', async () => {
      const caso = casoDeUso({
        ...SALIDA_VALIDA,
        especialidadSugerida: 'SECRETO_INTERNO',
      });

      await expect(caso.ejecutar({ descripcion: 'dolor' }, RECEPCION)).rejects.toThrow(
        /no encaja con las categorias permitidas/,
      );
      await expect(
        caso.ejecutar({ descripcion: 'dolor' }, RECEPCION),
      ).rejects.not.toThrow(/SECRETO_INTERNO/);
    });
  });


  /*
    ──────────────────────────────────────────────────────────────────────────
    PRETRIAJE VIRTUAL: DE QUIEN ES LA SESION
    ──────────────────────────────────────────────────────────────────────────

    Es lo unico que el pretriaje virtual añade a este caso de uso, y es una
    regla de ATRIBUCION de un dato de salud sobre una tabla append-only: si se
    atribuye a quien no corresponde, no se puede corregir despues.

    Las cuatro pruebas cubren los cuatro caminos posibles, y la tercera —la del
    `pacienteId` que COINCIDE con el propio— es la que parece excesiva y no lo
    es: aceptar el campo cuando acierta enseña que el campo existe.
  */
  describe('atribucion de la sesion (pretriaje virtual)', () => {
    it('al paciente se le IMPONE su ficha desde el token', async () => {
      const sesion = await casoDeUso(SALIDA_VALIDA).ejecutar(
        { descripcion: 'me duele una muela desde hace dos dias' },
        PACIENTE,
      );

      expect(sesion.pacienteId).toBe(FICHA_PROPIA);
      expect(persistido?.pacienteId).toBe(FICHA_PROPIA);
    });

    it('recepcion SI puede declarar de quien es', async () => {
      // La asimetria deliberada: recepcion transcribe lo que alguien describe
      // por telefono, asi que tiene que poder decir a quien pertenece.
      const sesion = await casoDeUso(SALIDA_VALIDA).ejecutar(
        { descripcion: 'dolor al morder desde el lunes', pacienteId: FICHA_AJENA },
        RECEPCION,
      );

      expect(sesion.pacienteId).toBe(FICHA_AJENA);
    });

    it('un paciente que declara una ficha AJENA recibe 403, no se le ignora', async () => {
      const error = await errorAlEjecutar(
        casoDeUso(SALIDA_VALIDA).ejecutar(
          { descripcion: 'dolor fuerte en la encia', pacienteId: FICHA_AJENA },
          PACIENTE,
        ),
      );

      expect(error).toBeInstanceOf(AtribucionDeTriajeNoPermitidaError);
      // Y no se persistio nada a nombre de nadie.
      expect(persistido).toBeUndefined();
    });

    it('tampoco se acepta el campo cuando COINCIDE con la ficha propia', async () => {
      /*
        Podria parecer inofensivo —el resultado seria el mismo— y aun asi se
        rechaza: si el campo funciona cuando acierta, el cliente aprende que
        existe y lo usa. El dia que el backend dejara de imponerlo, ese cliente
        estaria triajando a nombre de otro. La atribucion sale del token y de
        ningun otro sitio.
      */
      const error = await errorAlEjecutar(
        casoDeUso(SALIDA_VALIDA).ejecutar(
          { descripcion: 'sensibilidad al frio', pacienteId: FICHA_PROPIA },
          PACIENTE,
        ),
      );

      expect(error).toBeInstanceOf(AtribucionDeTriajeNoPermitidaError);
    });

    it('una cuenta PACIENTE sin ficha recibe 403 con instrucciones', async () => {
      const error = await errorAlEjecutar(
        casoDeUso(SALIDA_VALIDA, perfilQueResuelve(null)).ejecutar(
          { descripcion: 'me sangra la encia al cepillarme' },
          PACIENTE,
        ),
      );

      expect(error).toBeInstanceOf(SolicitanteSinFichaDePacienteError);
      /*
        El filtro global deja pasar el mensaje de los 403, asi que tiene que ser
        util: se exige que diga QUE HACER —pedir el alta en recepcion— y no solo
        que algo falta. Insensible a mayusculas a proposito: lo que importa es
        que la instruccion este, no como se capitalice.
      */
      expect((error as Error).message).toMatch(/recepcion/iu);
    });

    it('NO se llama al modelo si la atribucion ya es invalida', async () => {
      /*
        LA PRUEBA QUE PROTEGE LA FACTURA, y la razon por la que la atribucion se
        resuelve ANTES de clasificar. Si el orden se invirtiera, un paciente sin
        ficha pagaria una clasificacion completa para recibir despues un 403 — y
        esta prueba es lo unico que impide que alguien «simplifique» ese orden.
      */
      await errorAlEjecutar(
        casoDeUso(SALIDA_VALIDA, perfilQueResuelve(null)).ejecutar(
          { descripcion: 'dolor intenso en el molar inferior' },
          PACIENTE,
        ),
      );

      expect(peticionEnviada).toBeUndefined();
    });
  });

      describe('higiene del texto libre en el camino de vuelta', () => {
    it('redacta la PII que el modelo haya copiado en el razonamiento', async () => {
      /*
        El razonamiento es el UNICO campo que el modelo redacta, y va a una tabla
        que no admite borrado. Si arrastrase un correo copiado de la entrada,
        quedaria ahi para siempre.
      */
      const caso = casoDeUso({
        ...SALIDA_VALIDA,
        razonamientoOrientativo:
          'Contactar a ana@clinica.test o al 71234567 para confirmar.',
      });

      const sesion = await caso.ejecutar({ descripcion: 'dolor de muela' }, RECEPCION);

      expect(sesion.clasificacion.razonamientoOrientativo).not.toContain(
        'ana@clinica.test',
      );
      expect(sesion.clasificacion.razonamientoOrientativo).not.toContain(
        '71234567',
      );
      expect(sesion.clasificacion.razonamientoOrientativo).toContain('[CORREO]');
    });

    it('no descarta la clasificacion por tener PII en el razonamiento', async () => {
      // Urgencia y especialidad siguen siendo validas y utiles: tirar la sesion
      // entera perderia informacion buena por un defecto de redaccion.
      const caso = casoDeUso({
        ...SALIDA_VALIDA,
        razonamientoOrientativo: 'Llamar al 71234567 antes de la cita.',
      });

      const sesion = await caso.ejecutar({ descripcion: 'dolor de muela' }, RECEPCION);

      expect(sesion.clasificacion.urgencia).toBe('ALTA');
      expect(persistido).toBeDefined();
    });
  });
});
