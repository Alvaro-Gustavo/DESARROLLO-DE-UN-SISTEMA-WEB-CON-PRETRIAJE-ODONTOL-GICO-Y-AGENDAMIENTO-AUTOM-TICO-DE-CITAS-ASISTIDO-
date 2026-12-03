import type { NotificadorPort } from '../../../../shared/domain/ports/notificador.port';
import { PerfilPacientePort } from '../../../../shared/domain/ports/perfil-paciente.port';
import { RelojPort } from '../../../../shared/domain/ports/reloj.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { EstadoCita } from '../../../citas/domain/value-objects/estado-cita.vo';
import { SolicitudDeReprogramacion } from '../../domain/entities/solicitud-de-reprogramacion.entity';
import {
  CitaNoReprogramableError,
  CitaParaReprogramarNoEncontradaError,
  LimiteDeReprogramacionesAlcanzadoError,
  ReprogramacionFueraDePlazoError,
  SolicitanteSinFichaDePacienteError,
} from '../../domain/errors/reprogramaciones.errors';
import {
  ContextoDeCita,
  DatosParaRegistrar,
  SolicitudReprogramacionRepositoryPort,
} from '../../domain/ports/solicitud-reprogramacion.repository.port';
import { MotivoDeReprogramacion } from '../../domain/value-objects/motivo-de-reprogramacion.vo';
import { SolicitarReprogramacionUseCase } from './solicitar-reprogramacion.use-case';

/*
  CASO DE USO DE LA SOLICITUD DE REPROGRAMACION (RN-12, RN-13).

  Dos cosas se prueban aqui que la politica de dominio NO puede probar sola:

    1. LA DEFENSA CONTRA EL IDOR. Que una cita ajena y una inexistente den la
       MISMA respuesta. Es la unica decision de seguridad del caso de uso, y la
       clase de propiedad que se rompe al "mejorar" un mensaje de error.
    2. EL ORDEN DE LAS COMPROBACIONES. Que no se consulte la base antes de validar
       lo gratuito, y que la propiedad de la cita se resuelva ANTES de evaluar la
       politica — porque evaluar primero filtraria por el codigo de error el
       estado de una cita que no es tuya.
*/

const HORA = 3_600_000;
const AHORA = new Date('2026-10-06T18:00:00.000Z');

const UUID_CITA = '6f1a0f3e-0000-4000-8000-0000000000c1';
const UUID_USUARIO = '6f1a0f3e-0000-4000-8000-0000000000u1'.replace('u', 'a');
const PACIENTE_PROPIO = '6f1a0f3e-0000-4000-8000-0000000000p1'.replace('p', 'b');
const PACIENTE_AJENO = '6f1a0f3e-0000-4000-8000-0000000000p2'.replace('p', 'b');

const reloj: RelojPort = { ahora: () => AHORA };

const solicitantePaciente: Solicitante = {
  usuarioId: UUID_USUARIO,
  rol: RolUsuario.PACIENTE,
};

/** Contexto de una cita sana: propia, AGENDADA, dentro de dos dias. */
const contextoSano = (
  extra: Partial<ContextoDeCita> = {},
): ContextoDeCita => ({
  pacienteId: PACIENTE_PROPIO,
  estado: EstadoCita.AGENDADA,
  inicio: new Date(AHORA.getTime() + 48 * HORA),
  vecesReprogramada: 0,
  ...extra,
});

/**
 * Los metodos de la mitad de recepcion, cableados para EXPLOTAR si se llaman.
 *
 * NO ES RELLENO PARA CONTENTAR AL COMPILADOR. El puerto crecio al anadir la
 * bandeja y la resolucion, y TypeScript rompio estos dobles — que es exactamente
 * lo que debe hacer. Devolver valores vacios habria callado el error sin decir
 * nada; lanzando, cada metodo se convierte en una asercion: **el caso de uso del
 * paciente no toca ninguna operacion de recepcion**. Si algun dia alguien le
 * hiciera consultar la bandeja o resolver el tramite, estas pruebas lo dirian.
 */
const metodosDeRecepcionProhibidos = () => ({
  listarPendientes: (): never => {
    throw new Error('Solicitar no debe consultar la bandeja de recepcion');
  },
  buscarCitaDeSolicitudPendiente: (): never => {
    throw new Error('Solicitar no debe leer por solicitud: todavia no existe');
  },
  listarDeResponsable: (): never => {
    throw new Error('Solicitar no lista las solicitudes del portal');
  },
  buscarSolicitudPendienteDeCita: (): never => {
    throw new Error('Solicitar no busca tramites pendientes: eso es de recepcion');
  },
  resolver: (): never => {
    throw new Error('Solicitar no debe resolver: eso es el acto de recepcion');
  },
});

interface Dobles {
  readonly caso: SolicitarReprogramacionUseCase;
  readonly registradas: DatosParaRegistrar[];
  readonly consultas: string[];
  readonly avisos: jest.Mocked<NotificadorPort>;
}

/**
 * Ejecuta esperando un fallo y DEVUELVE el error.
 *
 * EXISTE PARA QUE NINGUNA PRUEBA PASE EN VACIO. La forma corta —`.catch((error) =>
 * expect(...))`— tiene un defecto que no se ve: si el caso de uso dejara de
 * lanzar, el `catch` nunca se ejecutaria, ninguna asercion correria y la prueba
 * seguiria verde. Es decir, la prueba del fallo desapareceria justo el dia en que
 * el fallo apareciera. Esto lanza explicitamente si la promesa se resuelve.
 */
const errorAlEjecutar = async (
  caso: SolicitarReprogramacionUseCase,
  comando: { citaId: string; motivo: unknown },
  solicitante: Solicitante = solicitantePaciente,
): Promise<Error> => {
  try {
    await caso.ejecutar(comando, solicitante);
  } catch (error) {
    return error as Error;
  }

  throw new Error('Se esperaba un rechazo y la operacion se completo');
};

const armar = (opciones: {
  contexto?: ContextoDeCita | null;
  pacienteDelToken?: string | null;
}): Dobles => {
  const registradas: DatosParaRegistrar[] = [];
  const consultas: string[] = [];
  const avisos: jest.Mocked<NotificadorPort> = {
    encolar: jest.fn().mockResolvedValue(undefined),
  };

  const repositorio: SolicitudReprogramacionRepositoryPort = {
    ...metodosDeRecepcionProhibidos(),
    buscarContextoDeCita: (citaId) => {
      consultas.push(citaId);
      return Promise.resolve(opciones.contexto ?? null);
    },
    registrar: (datos) => {
      registradas.push(datos);
      return Promise.resolve(
        SolicitudDeReprogramacion.crear({
          id: '6f1a0f3e-0000-4000-8000-0000000000ff',
          citaId: datos.citaId,
          solicitadoPor: datos.solicitadoPor,
          motivo: datos.motivo,
          estado: 'PENDIENTE' as never,
          creadoEn: AHORA,
        }),
      );
    },
  };

  const perfiles: PerfilPacientePort = {
    resolverPacienteIdPorUsuario: () =>
      Promise.resolve(
        opciones.pacienteDelToken === undefined
          ? PACIENTE_PROPIO
          : opciones.pacienteDelToken,
      ),
  };

  return {
    caso: new SolicitarReprogramacionUseCase(
      repositorio,
      perfiles,
      reloj,
      avisos,
    ),
    registradas,
    consultas,
    avisos,
  };
};

// ---------------------------------------------------------------------------
describe('El camino que funciona', () => {
  it('registra el tramite con el motivo recortado', async () => {
    const { caso, registradas } = armar({ contexto: contextoSano() });

    const solicitud = await caso.ejecutar(
      { citaId: UUID_CITA, motivo: '  Viaje de trabajo  ' },
      solicitantePaciente,
    );

    expect(solicitud.estaPendiente).toBe(true);
    expect(registradas).toHaveLength(1);
    expect(registradas[0].motivo.valor).toBe('Viaje de trabajo');
  });

  /*
    SE FIRMA CON EL USUARIO DEL TOKEN, NO CON EL pacienteId. La columna
    `solicitado_por` apunta a `usuarios`: lo que la tabla registra es quien pulso,
    no de quien es la ficha. La distincion importara el dia que un tutor solicite
    por un menor (RN-19), donde las dos cosas seran personas distintas.
  */
  it('firma la solicitud con el usuario del token', async () => {
    const { caso, registradas } = armar({ contexto: contextoSano() });

    await caso.ejecutar(
      { citaId: UUID_CITA, motivo: 'Viaje' },
      solicitantePaciente,
    );

    expect(registradas[0].solicitadoPor).toBe(UUID_USUARIO);
    expect(registradas[0].solicitadoPor).not.toBe(PACIENTE_PROPIO);
  });

  it('usa el citaId de la ruta', async () => {
    const { caso, registradas, consultas } = armar({
      contexto: contextoSano(),
    });

    await caso.ejecutar(
      { citaId: UUID_CITA, motivo: 'Viaje' },
      solicitantePaciente,
    );

    expect(consultas).toEqual([UUID_CITA]);
    expect(registradas[0].citaId).toBe(UUID_CITA);
  });
});

// ---------------------------------------------------------------------------
describe('La defensa contra el IDOR (ASVS V4.1.1)', () => {
  /*
    LAS DOS PRUEBAS SIGUIENTES SON LA MISMA PROPIEDAD VISTA DESDE LOS DOS LADOS, y
    por eso van juntas: una cita que no existe y una que existe pero es de otro
    tienen que producir EL MISMO error. Si difirieran, un paciente podria recorrer
    identificadores y quedarse con los que dan "no es tuya": una lista de citas
    reales de otras personas.
  */
  it('una cita inexistente da CitaParaReprogramarNoEncontradaError', async () => {
    const { caso } = armar({ contexto: null });

    await expect(
      caso.ejecutar({ citaId: UUID_CITA, motivo: 'Viaje' }, solicitantePaciente),
    ).rejects.toThrow(CitaParaReprogramarNoEncontradaError);
  });

  it('una cita de OTRO paciente da el MISMO error, no uno distinto', async () => {
    const { caso } = armar({
      contexto: contextoSano({ pacienteId: PACIENTE_AJENO }),
    });

    await expect(
      caso.ejecutar({ citaId: UUID_CITA, motivo: 'Viaje' }, solicitantePaciente),
    ).rejects.toThrow(CitaParaReprogramarNoEncontradaError);
  });

  it('y el mensaje es identico en los dos casos', async () => {
    const inexistente = armar({ contexto: null });
    const ajena = armar({
      contexto: contextoSano({ pacienteId: PACIENTE_AJENO }),
    });

    const mensajeDe = async (d: Dobles): Promise<string> =>
      (await errorAlEjecutar(d.caso, { citaId: UUID_CITA, motivo: 'Viaje' }))
        .message;

    expect(await mensajeDe(inexistente)).toBe(await mensajeDe(ajena));
  });

  /*
    NO SE REGISTRA NADA. Obvio de leer y lo que de verdad importa: si la escritura
    ocurriera antes de la comprobacion, un paciente habria dejado una solicitud
    sobre la cita de otro.
  */
  it('no escribe nada cuando la cita es ajena', async () => {
    const { caso, registradas } = armar({
      contexto: contextoSano({ pacienteId: PACIENTE_AJENO }),
    });

    await expect(
      caso.ejecutar({ citaId: UUID_CITA, motivo: 'Viaje' }, solicitantePaciente),
    ).rejects.toThrow();
    expect(registradas).toHaveLength(0);
  });

  /*
    LA PROPIEDAD SE RESUELVE ANTES QUE LA POLITICA, y esta prueba es la que lo
    fija. Una cita AJENA que ademas esta CANCELADA tiene que dar 404 y no 409: si
    diera el error del estado, el codigo de respuesta estaria revelando en que
    estado esta la cita de otra persona.
  */
  it('una cita ajena Y cancelada sigue dando 404, no el error de estado', async () => {
    const { caso } = armar({
      contexto: contextoSano({
        pacienteId: PACIENTE_AJENO,
        estado: EstadoCita.CANCELADA,
      }),
    });

    await expect(
      caso.ejecutar({ citaId: UUID_CITA, motivo: 'Viaje' }, solicitantePaciente),
    ).rejects.toThrow(CitaParaReprogramarNoEncontradaError);
  });

  /*
    UN ROL QUE NO ES PACIENTE RECIBE TAMBIEN EL 404, no un 403. A un odontologo
    que pruebe este endpoint no hay que confirmarle que el identificador que uso
    corresponde a una cita real. El `RolesGuard` ya lo habria cortado antes; esta
    es la segunda capa, que no debe depender de que el decorador siga puesto.
  */
  it.each([
    RolUsuario.ODONTOLOGO,
    RolUsuario.RECEPCIONISTA,
    RolUsuario.SUPERADMIN,
  ])('el rol %s recibe el mismo 404 y no consulta la base', async (rol) => {
    const { caso, consultas } = armar({ contexto: contextoSano() });

    await expect(
      caso.ejecutar(
        { citaId: UUID_CITA, motivo: 'Viaje' },
        { usuarioId: UUID_USUARIO, rol },
      ),
    ).rejects.toThrow(CitaParaReprogramarNoEncontradaError);
    expect(consultas).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
describe('El orden de las comprobaciones', () => {
  /*
    LO GRATUITO ANTES DE LO QUE CUESTA UNA CONSULTA. Una peticion sin motivo no
    merece dos viajes a la base, y en un endpoint que cualquier paciente
    autenticado puede llamar eso tambien es una pequena defensa frente a quien lo
    use para generar carga.
  */
  it('un motivo vacio se rechaza sin consultar la base', async () => {
    const { caso, consultas } = armar({ contexto: contextoSano() });

    await expect(
      caso.ejecutar({ citaId: UUID_CITA, motivo: '   ' }, solicitantePaciente),
    ).rejects.toThrow();
    expect(consultas).toHaveLength(0);
  });

  it('sin ficha de paciente no se consulta la cita', async () => {
    const { caso, consultas } = armar({
      contexto: contextoSano(),
      pacienteDelToken: null,
    });

    await expect(
      caso.ejecutar({ citaId: UUID_CITA, motivo: 'Viaje' }, solicitantePaciente),
    ).rejects.toThrow(SolicitanteSinFichaDePacienteError);
    expect(consultas).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
describe('Los rechazos de la politica, traducidos', () => {
  it('fuera de plazo: 403 con las horas que faltan en el mensaje', async () => {
    const { caso, registradas } = armar({
      contexto: contextoSano({ inicio: new Date(AHORA.getTime() + 5 * HORA) }),
    });

    const error = await errorAlEjecutar(caso, {
      citaId: UUID_CITA,
      motivo: 'Viaje',
    });

    expect(error).toBeInstanceOf(ReprogramacionFueraDePlazoError);
    // Y el mensaje es lo accionable: dice 5 h y dice las 24 que hacen falta.
    expect(error.message).toContain('5 h');
    expect(error.message).toContain('24 h');
    expect(registradas).toHaveLength(0);
  });

  /*
    EL NUMERO DEL MENSAJE SALE DEL MISMO INSTANTE QUE DECIDIO. El caso de uso lee
    el reloj UNA vez y lo reutiliza para redactar el error; la primera version lo
    leia dos veces, y en el borde exacto de las 24 h eso podia producir un rechazo
    cuyo texto dijera «faltan 24 h» — contradiciendo su propia causa. Esta prueba
    lo fija con un reloj que avanzaria si se le llamara otra vez.
  */
  it('el mensaje no se contradice: el reloj se lee una sola vez', async () => {
    let llamadas = 0;
    const relojQueAvanza: RelojPort = {
      ahora: () => {
        llamadas += 1;
        // Cada lectura adelanta una hora: si el caso de uso leyera dos veces, el
        // texto hablaria de un instante distinto del que decidio.
        return new Date(AHORA.getTime() + (llamadas - 1) * HORA);
      },
    };

    const repositorio: SolicitudReprogramacionRepositoryPort = {
      ...metodosDeRecepcionProhibidos(),
      buscarContextoDeCita: () =>
        Promise.resolve(
          contextoSano({ inicio: new Date(AHORA.getTime() + 10 * HORA) }),
        ),
      registrar: () => Promise.reject(new Error('no deberia registrar')),
    };
    const perfiles: PerfilPacientePort = {
      resolverPacienteIdPorUsuario: () => Promise.resolve(PACIENTE_PROPIO),
    };

    const caso = new SolicitarReprogramacionUseCase(
      repositorio,
      perfiles,
      relojQueAvanza,
      { encolar: jest.fn().mockResolvedValue(undefined) },
    );

    const error = await errorAlEjecutar(caso, {
      citaId: UUID_CITA,
      motivo: 'Viaje',
    });

    expect(error.message).toContain('10 h');
    expect(llamadas).toBe(1);
  });

  it('estado no reprogramable: 409 y nombra el estado en la propiedad', async () => {
    const { caso } = armar({
      contexto: contextoSano({ estado: EstadoCita.CANCELADA }),
    });

    const error = await errorAlEjecutar(caso, {
      citaId: UUID_CITA,
      motivo: 'Viaje',
    });

    expect(error).toBeInstanceOf(CitaNoReprogramableError);
    expect((error as CitaNoReprogramableError).estadoActual).toBe(
      EstadoCita.CANCELADA,
    );
  });

  it('limite de RN-13 alcanzado: 403 y dice cuantas veces', async () => {
    const { caso } = armar({ contexto: contextoSano({ vecesReprogramada: 2 }) });

    const error = await errorAlEjecutar(caso, {
      citaId: UUID_CITA,
      motivo: 'Viaje',
    });

    expect(error).toBeInstanceOf(LimiteDeReprogramacionesAlcanzadoError);
    expect(error.message).toContain('2 veces');
  });

  it('el borde exacto de 24 h SI registra', async () => {
    const { caso, registradas } = armar({
      contexto: contextoSano({ inicio: new Date(AHORA.getTime() + 24 * HORA) }),
    });

    await caso.ejecutar(
      { citaId: UUID_CITA, motivo: 'Viaje' },
      solicitantePaciente,
    );

    expect(registradas).toHaveLength(1);
  });

  it('un milisegundo por debajo del borde NO registra', async () => {
    const { caso, registradas } = armar({
      contexto: contextoSano({
        inicio: new Date(AHORA.getTime() + 24 * HORA - 1),
      }),
    });

    await expect(
      caso.ejecutar({ citaId: UUID_CITA, motivo: 'Viaje' }, solicitantePaciente),
    ).rejects.toThrow(ReprogramacionFueraDePlazoError);
    expect(registradas).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
describe('El motivo', () => {
  it.each([
    ['vacio', ''],
    ['solo espacios', '    '],
    ['ausente', undefined],
    ['no texto', 99],
  ])('rechaza un motivo %s', async (_caso, motivo) => {
    const { caso } = armar({ contexto: contextoSano() });

    await expect(
      caso.ejecutar({ citaId: UUID_CITA, motivo }, solicitantePaciente),
    ).rejects.toThrow();
  });

  it('acepta exactamente 500 caracteres', async () => {
    const { caso, registradas } = armar({ contexto: contextoSano() });

    await caso.ejecutar(
      { citaId: UUID_CITA, motivo: 'a'.repeat(500) },
      solicitantePaciente,
    );

    expect(registradas[0].motivo.valor.length).toBe(500);
  });

  it('rechaza 501', async () => {
    const { caso } = armar({ contexto: contextoSano() });

    await expect(
      caso.ejecutar(
        { citaId: UUID_CITA, motivo: 'a'.repeat(501) },
        solicitantePaciente,
      ),
    ).rejects.toThrow();
  });
});

// ---------------------------------------------------------------------------
describe('El VO del motivo llega construido al puerto', () => {
  /*
    EL PUERTO RECIBE UN `MotivoDeReprogramacion`, NO UNA CADENA. Parece un detalle
    de tipos y es una garantia: el adaptador no puede escribir en la columna un
    texto que no haya pasado por la validacion, porque no tiene forma de
    construir el VO sin pasar por `crear`.
  */
  it('el adaptador no puede recibir texto sin validar', async () => {
    const { caso, registradas } = armar({ contexto: contextoSano() });

    await caso.ejecutar(
      { citaId: UUID_CITA, motivo: 'Viaje' },
      solicitantePaciente,
    );

    expect(registradas[0].motivo).toBeInstanceOf(MotivoDeReprogramacion);
  });
});

// ---------------------------------------------------------------------------
describe('Correo al odontologo titular (motor de notificaciones)', () => {
  it('una solicitud registrada avisa REPROGRAMACION_SOLICITADA de esa cita', async () => {
    const { caso, avisos } = armar({ contexto: contextoSano() });

    await caso.ejecutar({ citaId: UUID_CITA, motivo: 'Viaje de trabajo' }, solicitantePaciente);

    expect(avisos.encolar).toHaveBeenCalledTimes(1);
    expect(avisos.encolar).toHaveBeenCalledWith({
      tipo: 'REPROGRAMACION_SOLICITADA',
      citaId: UUID_CITA,
    });
  });

  it('una solicitud rechazada por la politica no avisa a nadie', async () => {
    const { caso, avisos } = armar({
      contexto: contextoSano({ estado: EstadoCita.CANCELADA }),
    });

    await errorAlEjecutar(caso, { citaId: UUID_CITA, motivo: 'Viaje' });

    expect(avisos.encolar).not.toHaveBeenCalled();
  });
});
