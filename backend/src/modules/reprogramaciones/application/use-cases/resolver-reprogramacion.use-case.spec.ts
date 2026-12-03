import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import type { NotificadorPort } from '../../../../shared/domain/ports/notificador.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { EstadoCita } from '../../../citas/domain/value-objects/estado-cita.vo';
import {
  EstadoSolicitud,
  SolicitudDeReprogramacion,
} from '../../domain/entities/solicitud-de-reprogramacion.entity';
import {
  CitaNoReprogramableError,
  FranjaNuevaNoDeclaradaError,
  LimiteDeReprogramacionesAlcanzadoError,
  SolicitudDeReprogramacionNoEncontradaError,
} from '../../domain/errors/reprogramaciones.errors';
import {
  CitaParaMover,
  DatosParaResolver,
  SolicitudReprogramacionRepositoryPort,
} from '../../domain/ports/solicitud-reprogramacion.repository.port';
import { MotivoDeReprogramacion } from '../../domain/value-objects/motivo-de-reprogramacion.vo';
import { PoliticaDeReprogramacion } from '../../domain/value-objects/politica-de-reprogramacion';
import {
  LOS_DOS_ACTOS_SON_DISJUNTOS,
  ROLES_QUE_RESUELVEN_REPROGRAMACION,
  ROLES_QUE_SOLICITAN_REPROGRAMACION,
} from '../visibilidad';
import { ResolverReprogramacionUseCase } from './resolver-reprogramacion.use-case';

/*
  LA RESOLUCION DEL TRAMITE POR RECEPCION (RN-12, RN-13).

  Tres cosas se prueban aqui que ni la politica ni el adaptador pueden probar
  solas:

    1. EL LIMITE DE RN-13 EN LA APROBACION. La tercera se deniega, siempre. Es la
       barrera que impide mover una cita indefinidamente conservando el mismo
       adelanto, y la razon por la que existe `chk_limite_reprogramaciones`.
    2. QUE EL RECHAZO NO EXIGE LA POLITICA. Una cita cerrada o agotada tiene que
       poder recibir un «no» con explicacion; si se le exigiera, su tramite se
       quedaria PENDIENTE para siempre bloqueando el indice unico parcial — y el
       paciente no podria ni volver a solicitar.
    3. QUE LA DURACION NO VIENE DEL CLIENTE. Solo la hora de inicio; el largo sale
       de la cita original. Aceptarlo seria una via para convertir una limpieza de
       30 min en una de 3 h sin pasar por el catalogo ni por el precio.
*/

const HORA = 3_600_000;
const MINUTO = 60_000;

const UUID_SOL = '6f1a0f3e-0000-4000-8000-0000000000a1';
const UUID_CITA = '6f1a0f3e-0000-4000-8000-0000000000a2';
const UUID_PAC = '6f1a0f3e-0000-4000-8000-0000000000a3';
const UUID_DOC = '6f1a0f3e-0000-4000-8000-0000000000a4';
const UUID_TIPO = '6f1a0f3e-0000-4000-8000-0000000000a5';
const UUID_USUARIO = '6f1a0f3e-0000-4000-8000-0000000000a6';

const INICIO = new Date('2027-06-20T15:00:00.000Z');

const recepcion: Solicitante = {
  usuarioId: UUID_USUARIO,
  rol: RolUsuario.RECEPCIONISTA,
};

/** Cita movible: AGENDADA, 30 min, sin reprogramaciones previas. */
const citaSana = (extra: Partial<CitaParaMover> = {}): CitaParaMover => ({
  id: UUID_CITA,
  pacienteId: UUID_PAC,
  doctorId: UUID_DOC,
  tipoTratamientoId: UUID_TIPO,
  estado: EstadoCita.AGENDADA,
  inicio: INICIO,
  fin: new Date(INICIO.getTime() + 30 * MINUTO),
  vecesReprogramada: 0,
  ...extra,
});

interface Dobles {
  readonly caso: ResolverReprogramacionUseCase;
  readonly resueltas: DatosParaResolver[];
  readonly avisos: jest.Mocked<NotificadorPort>;
}

const armar = (cita: CitaParaMover | null): Dobles => {
  const resueltas: DatosParaResolver[] = [];

  const repositorio: SolicitudReprogramacionRepositoryPort = {
    buscarContextoDeCita: (): never => {
      throw new Error('Resolver no consulta por citaId: parte de la solicitud');
    },
    registrar: (): never => {
      throw new Error('Resolver no registra: eso es el acto del paciente');
    },
    listarPendientes: (): never => {
      throw new Error('Resolver no lista la bandeja');
    },
    buscarCitaDeSolicitudPendiente: () => Promise.resolve(cita),
    listarDeResponsable: (): never => {
      throw new Error('Resolver no lista las solicitudes del portal');
    },
    // La cita tiene tramite pendiente solo si el doble la conoce.
    buscarSolicitudPendienteDeCita: (citaId) =>
      Promise.resolve(cita !== null && citaId === cita.id ? UUID_SOL : null),
    resolver: (datos) => {
      resueltas.push(datos);
      return Promise.resolve({
        solicitud: SolicitudDeReprogramacion.reconstituir({
          id: UUID_SOL,
          citaId: UUID_CITA,
          solicitadoPor: UUID_PAC,
          motivo: MotivoDeReprogramacion.crear('Viaje'),
          estado:
            datos.decision.tipo === 'APROBADA'
              ? EstadoSolicitud.APROBADA
              : EstadoSolicitud.RECHAZADA,
          creadoEn: INICIO,
        }),
        citaNuevaId: datos.decision.tipo === 'APROBADA' ? UUID_DOC : null,
      });
    },
  };

  const avisos: jest.Mocked<NotificadorPort> = {
    encolar: jest.fn().mockResolvedValue(undefined),
  };

  return {
    caso: new ResolverReprogramacionUseCase(repositorio, avisos),
    resueltas,
    avisos,
  };
};

/** Ejecuta esperando fallo y devuelve el error, para que nada pase en vacio. */
const errorAlEjecutar = async (
  caso: ResolverReprogramacionUseCase,
  comando: Parameters<ResolverReprogramacionUseCase['ejecutar']>[0],
  solicitante: Solicitante = recepcion,
): Promise<Error> => {
  try {
    await caso.ejecutar(comando, solicitante);
  } catch (error) {
    return error as Error;
  }

  throw new Error('Se esperaba un rechazo y la operacion se completo');
};

const aprobacion = (fechaHoraInicio = '2027-06-27T15:00:00.000Z') => ({
  solicitudId: UUID_SOL,
  decision: 'APROBADA',
  fechaHoraInicio,
});

// ---------------------------------------------------------------------------
describe('RN-13: el limite de dos, en la aprobacion', () => {
  it.each([0, 1])('con %i reprogramaciones previas se aprueba', async (veces) => {
    const { caso, resueltas } = armar(citaSana({ vecesReprogramada: veces }));

    await caso.ejecutar(aprobacion(), recepcion);

    expect(resueltas).toHaveLength(1);
    expect(resueltas[0].decision.tipo).toBe('APROBADA');
  });

  /*
    LA TERCERA SE DENIEGA, Y ES LA PRUEBA CENTRAL DE ESTA MITAD. El contador de la
    cita llega a 2 tras dos traslados; el tercero es el que RN-13 existe para
    impedir, porque sin tope se podria mover una cita indefinidamente conservando
    el mismo adelanto del 30%.
  */
  it('con 2 se DENIEGA la tercera, y no se escribe nada', async () => {
    const { caso, resueltas } = armar(citaSana({ vecesReprogramada: 2 }));

    const error = await errorAlEjecutar(caso, aprobacion());

    expect(error).toBeInstanceOf(LimiteDeReprogramacionesAlcanzadoError);
    expect(error.message).toContain('2 veces');
    expect(resueltas).toHaveLength(0);
  });

  it('el tope sigue siendo el del CHECK de la tabla', () => {
    expect(PoliticaDeReprogramacion.MAXIMO_REPROGRAMACIONES).toBe(2);
  });

  /*
    EL CONTADOR DE LA SUCESORA SUMA UNO, no se reinicia. Es lo que hace que el tope
    sea de la CITA y no de cada solicitud: sin esto, tres traslados sucesivos
    darian tres citas con el contador a 1 y el limite no limitaria nada.
  */
  it.each([
    [0, 1],
    [1, 2],
  ])('la sucesora de una cita con %i veces lleva %i', (origen, esperado) => {
    expect(PoliticaDeReprogramacion.vecesDeLaSucesora(origen)).toBe(esperado);
  });

  it('la sucesora de la segunda llegaria a 3, que el CHECK rechaza', () => {
    // Se fija el numero para que quede claro por que la politica tiene que
    // denegar ANTES: si llegara a la insercion, el motor devolveria un 500.
    expect(PoliticaDeReprogramacion.vecesDeLaSucesora(2)).toBe(3);
    expect(3).toBeGreaterThan(PoliticaDeReprogramacion.MAXIMO_REPROGRAMACIONES);
  });
});

// ---------------------------------------------------------------------------
describe('El rechazo NO exige la politica', () => {
  const rechazo = {
    solicitudId: UUID_SOL,
    decision: 'RECHAZADA',
    observacion: 'Sin huecos esa semana',
  };

  /*
    ES LA ASIMETRIA IMPORTANTE DE ESTE CASO DE USO. Un rechazo no toca la cita, asi
    que no le afecta el estado ni el limite. Si se le exigieran, una cita cancelada
    o agotada tendria un tramite IRRESOLUBLE: se quedaria PENDIENTE para siempre
    ocupando el indice unico parcial, y el paciente no podria ni volver a
    solicitar.
  */
  it.each([
    ['cancelada', { estado: EstadoCita.CANCELADA }],
    ['completada', { estado: EstadoCita.COMPLETADA }],
    ['agotada por RN-13', { vecesReprogramada: 2 }],
  ])('una cita %s se puede RECHAZAR', async (_caso, extra) => {
    const { caso, resueltas } = armar(citaSana(extra));

    await caso.ejecutar(rechazo, recepcion);

    expect(resueltas).toHaveLength(1);
    expect(resueltas[0].decision.tipo).toBe('RECHAZADA');
  });

  it('la observacion es OBLIGATORIA al rechazar', async () => {
    const { caso, resueltas } = armar(citaSana());

    const error = await errorAlEjecutar(caso, {
      solicitudId: UUID_SOL,
      decision: 'RECHAZADA',
    });

    expect(error).toBeInstanceOf(ValorInvalidoError);
    expect(resueltas).toHaveLength(0);
  });

  it.each(['', '   ', '\t\n'])(
    'una observacion vacia («%s») no sirve como explicacion',
    async (observacion) => {
      const { caso } = armar(citaSana());

      await expect(
        errorAlEjecutar(caso, {
          solicitudId: UUID_SOL,
          decision: 'RECHAZADA',
          observacion,
        }),
      ).resolves.toBeInstanceOf(ValorInvalidoError);
    },
  );

  it('el rechazo NO lleva franja nueva al puerto', async () => {
    const { caso, resueltas } = armar(citaSana());

    await caso.ejecutar(rechazo, recepcion);

    expect(resueltas[0].decision).not.toHaveProperty('rangoNuevo');
  });
});

// ---------------------------------------------------------------------------
describe('La franja nueva', () => {
  it('conserva la DURACION de la cita original', async () => {
    const { caso, resueltas } = armar(
      citaSana({
        inicio: INICIO,
        // 90 minutos, no los 30 del caso base.
        fin: new Date(INICIO.getTime() + 90 * MINUTO),
      }),
    );

    await caso.ejecutar(aprobacion('2027-06-27T15:00:00.000Z'), recepcion);

    const decision = resueltas[0].decision;
    if (decision.tipo !== 'APROBADA') {
      throw new Error('se esperaba una aprobacion');
    }

    expect(decision.rangoNuevo.duracionMinutos()).toBe(90);
  });

  /*
    NO SE ACEPTA UN FIN DEL CLIENTE, y esta prueba lo fija por la via de comprobar
    que la duracion sale del origen. Aceptarlo permitiria convertir una limpieza de
    30 min en una de 3 h al reprogramarla, sin pasar por el catalogo ni por el
    precio: una via lateral para ocupar la agenda del odontologo.
  */
  it('el inicio nuevo manda y el fin se deriva', async () => {
    const { caso, resueltas } = armar(citaSana());

    await caso.ejecutar(aprobacion('2027-07-01T09:00:00.000Z'), recepcion);

    const decision = resueltas[0].decision;
    if (decision.tipo !== 'APROBADA') {
      throw new Error('se esperaba una aprobacion');
    }

    expect(decision.rangoNuevo.inicio.toISOString()).toBe(
      '2027-07-01T09:00:00.000Z',
    );
    expect(decision.rangoNuevo.fin.toISOString()).toBe(
      '2027-07-01T09:30:00.000Z',
    );
  });

  it('aprobar sin franja se rechaza', async () => {
    const { caso, resueltas } = armar(citaSana());

    const error = await errorAlEjecutar(caso, {
      solicitudId: UUID_SOL,
      decision: 'APROBADA',
    });

    expect(error).toBeInstanceOf(FranjaNuevaNoDeclaradaError);
    expect(resueltas).toHaveLength(0);
  });

  it.each(['', '   ', 'no-es-fecha', '2027-13-45T99:00:00Z'])(
    'una franja invalida («%s») se rechaza',
    async (fecha) => {
      const { caso } = armar(citaSana());

      await expect(errorAlEjecutar(caso, aprobacion(fecha))).resolves.toBeInstanceOf(
        Error,
      );
    },
  );
});

// ---------------------------------------------------------------------------
describe('El estado de la cita al aprobar', () => {
  it.each([EstadoCita.AGENDADA, EstadoCita.CONFIRMADA])(
    '%s se puede mover',
    async (estado) => {
      const { caso, resueltas } = armar(citaSana({ estado }));

      await caso.ejecutar(aprobacion(), recepcion);

      expect(resueltas).toHaveLength(1);
    },
  );

  it.each([
    EstadoCita.RESERVADA,
    EstadoCita.CHECKIN,
    EstadoCita.EN_ATENCION,
    EstadoCita.COMPLETADA,
    EstadoCita.CANCELADA,
    EstadoCita.NO_ASISTIO,
    EstadoCita.EXPIRADA,
  ])('%s no se puede mover', async (estado) => {
    const { caso, resueltas } = armar(citaSana({ estado }));

    const error = await errorAlEjecutar(caso, aprobacion());

    expect(error).toBeInstanceOf(CitaNoReprogramableError);
    expect(resueltas).toHaveLength(0);
  });

  /*
    EL ESTADO SE PRIORIZA SOBRE EL LIMITE, igual que en la solicitud: una cita
    cancelada que ademas agoto sus traslados informa de que esta cancelada. Decirle
    «ya se movio dos veces» de una cita que ya no existe mandaria a recepcion a
    explicar el limite en vez de la cancelacion.
  */
  it('una cita cancelada Y agotada informa del estado, no del limite', async () => {
    const { caso } = armar(
      citaSana({ estado: EstadoCita.CANCELADA, vecesReprogramada: 2 }),
    );

    const error = await errorAlEjecutar(caso, aprobacion());

    expect(error).toBeInstanceOf(CitaNoReprogramableError);
  });
});

// ---------------------------------------------------------------------------
describe('El plazo de 24 h NO se revalida al resolver', () => {
  /*
    ES UNA OMISION DELIBERADA, no un olvido, y conviene que haya una prueba que la
    fije: si alguien la «arreglara» anadiendo el plazo, el tramite que el paciente
    presento a tiempo moriria por la demora del propio consultorio.

    Aqui la cita empieza en una hora —muy por debajo del plazo— y recepcion la
    mueve igual, porque ya coordino el cambio con el odontologo, que es lo que el
    plazo protegia.
  */
  it('recepcion puede mover una cita que empieza en una hora', async () => {
    const dentroDeUnaHora = new Date(Date.now() + HORA);
    const { caso, resueltas } = armar(
      citaSana({
        inicio: dentroDeUnaHora,
        fin: new Date(dentroDeUnaHora.getTime() + 30 * MINUTO),
      }),
    );

    await caso.ejecutar(aprobacion('2027-07-05T10:00:00.000Z'), recepcion);

    expect(resueltas).toHaveLength(1);
  });

  it('`evaluarAplicacion` no mira el plazo: solo estado y limite', () => {
    // Una cita que empezo hace un mes sigue siendo «aplicable» para esta politica.
    expect(
      PoliticaDeReprogramacion.evaluarAplicacion({
        estado: EstadoCita.AGENDADA,
        vecesReprogramada: 0,
      }).permitida,
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('RBAC: los dos actos de RN-12 son disjuntos', () => {
  it.each([RolUsuario.RECEPCIONISTA, RolUsuario.SUPERADMIN])(
    '%s puede resolver',
    async (rol) => {
      const { caso, resueltas } = armar(citaSana());

      await caso.ejecutar(aprobacion(), { usuarioId: UUID_USUARIO, rol });

      expect(resueltas).toHaveLength(1);
    },
  );

  /*
    EL PACIENTE RECIBE 404 Y NO 403. Un 403 le confirmaria que existe una bandeja
    de tramites y que ese identificador corresponde a uno real; el 404 no dice
    nada. Mismo criterio que la solicitud aplica a los roles que no son paciente.
  */
  it.each([RolUsuario.PACIENTE, RolUsuario.ODONTOLOGO])(
    '%s recibe 404 al intentar resolver',
    async (rol) => {
      const { caso, resueltas } = armar(citaSana());

      const error = await errorAlEjecutar(caso, aprobacion(), {
        usuarioId: UUID_USUARIO,
        rol,
      });

      expect(error).toBeInstanceOf(SolicitudDeReprogramacionNoEncontradaError);
      expect(resueltas).toHaveLength(0);
    },
  );

  /*
    LA INTERSECCION VACIA ES LA FORMA COMPROBABLE DE «SOLICITA UNO, EJECUTA OTRO».
    Si un rol pudiera hacer las dos cosas, podria reprogramarse a si mismo sin que
    nadie coordinara nada y los dos actos que RN-12 separa volverian a ser uno. Es
    el mismo criterio que `chk_segregacion_autoriza_ejecuta` impone en el motor
    para los reembolsos de RN-10.
  */
  it('ningun rol puede solicitar Y resolver', () => {
    expect(LOS_DOS_ACTOS_SON_DISJUNTOS).toBe(true);

    const interseccion = ROLES_QUE_SOLICITAN_REPROGRAMACION.filter((rol) =>
      ROLES_QUE_RESUELVEN_REPROGRAMACION.includes(rol),
    );

    expect(interseccion).toEqual([]);
  });

  it('el paciente solicita; recepcion y superadmin resuelven', () => {
    expect([...ROLES_QUE_SOLICITAN_REPROGRAMACION]).toEqual([
      RolUsuario.PACIENTE,
    ]);
    expect([...ROLES_QUE_RESUELVEN_REPROGRAMACION].sort()).toEqual(
      [RolUsuario.RECEPCIONISTA, RolUsuario.SUPERADMIN].sort(),
    );
  });
});

// ---------------------------------------------------------------------------
describe('Cuando el tramite no esta disponible', () => {
  /*
    `null` CUBRE DOS CASOS Y LOS DOS SON 404: la solicitud no existe, o existe y ya
    no esta pendiente. No se distinguen porque la respuesta practica es la misma
    —no hay nada que resolver ahi— y la distincion real le llega mejor recargando
    la bandeja.
  */
  it('una solicitud inexistente o ya resuelta da 404', async () => {
    const { caso, resueltas } = armar(null);

    const error = await errorAlEjecutar(caso, aprobacion());

    expect(error).toBeInstanceOf(SolicitudDeReprogramacionNoEncontradaError);
    expect(resueltas).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
describe('La firma de la resolucion', () => {
  /*
    SE FIRMA CON QUIEN EJECUTA, no con quien pidio. `resuelto_por` apunta a
    `usuarios` y es la mitad de la trazabilidad que RN-12 exige: la fila dice quien
    lo pidio Y quien lo aplico, que son dos personas distintas por diseno.
  */
  it('resuelto_por es el usuario del token', async () => {
    const { caso, resueltas } = armar(citaSana());

    await caso.ejecutar(aprobacion(), recepcion);

    expect(resueltas[0].resueltoPor).toBe(UUID_USUARIO);
  });
});

// ---------------------------------------------------------------------------
describe('Correo al paciente al resolver (motor de notificaciones)', () => {
  const rechazo = {
    solicitudId: UUID_SOL,
    decision: 'RECHAZADA' as const,
    observacion: 'No hay franjas esa semana',
  };

  it('aprobada: avisa REPROGRAMACION_APLICADA de la cita NUEVA', async () => {
    const { caso, avisos } = armar(citaSana());

    await caso.ejecutar(aprobacion('2027-07-01T09:00:00.000Z'), recepcion);

    // El doble devuelve UUID_DOC como id de la cita nueva.
    expect(avisos.encolar).toHaveBeenCalledTimes(1);
    expect(avisos.encolar).toHaveBeenCalledWith({
      tipo: 'REPROGRAMACION_APLICADA',
      citaId: UUID_DOC,
    });
  });

  it('rechazada: avisa REPROGRAMACION_RECHAZADA de la cita original', async () => {
    const { caso, avisos } = armar(citaSana());

    await caso.ejecutar(rechazo, recepcion);

    expect(avisos.encolar).toHaveBeenCalledWith({
      tipo: 'REPROGRAMACION_RECHAZADA',
      citaId: UUID_CITA,
    });
  });

  it('una solicitud que ya no esta pendiente no avisa', async () => {
    const { caso, avisos } = armar(null);

    await expect(caso.ejecutar(rechazo, recepcion)).rejects.toBeDefined();
    expect(avisos.encolar).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
describe('POST /citas/:id/reprogramar/resolver: resolver por la cita', () => {
  it('localiza la solicitud pendiente de la cita y la resuelve igual', async () => {
    const { caso, resueltas, avisos } = armar(citaSana());

    const resultado = await caso.ejecutarPorCita(
      UUID_CITA,
      { decision: 'APROBADA', fechaHoraInicio: '2027-06-27T15:00:00.000Z' },
      recepcion,
    );

    expect(resueltas).toHaveLength(1);
    expect(resueltas[0].solicitudId).toBe(UUID_SOL);
    expect(resultado.citaNuevaId).not.toBeNull();
    // El aviso al paciente sale por el mismo camino que la bandeja.
    expect(avisos.encolar).toHaveBeenCalledTimes(1);
  });

  it('una cita sin tramite pendiente es 404 y no escribe nada', async () => {
    const { caso, resueltas } = armar(null);

    await expect(
      caso.ejecutarPorCita(UUID_CITA, { decision: 'RECHAZADA' }, recepcion),
    ).rejects.toBeInstanceOf(SolicitudDeReprogramacionNoEncontradaError);
    expect(resueltas).toHaveLength(0);
  });

  it('un paciente no puede usarla como oraculo: 404 antes de buscar', async () => {
    const { caso, resueltas } = armar(citaSana());

    await expect(
      caso.ejecutarPorCita(
        UUID_CITA,
        { decision: 'RECHAZADA', observacion: 'no' },
        { usuarioId: UUID_PAC, rol: RolUsuario.PACIENTE },
      ),
    ).rejects.toBeInstanceOf(SolicitudDeReprogramacionNoEncontradaError);
    expect(resueltas).toHaveLength(0);
  });
});
