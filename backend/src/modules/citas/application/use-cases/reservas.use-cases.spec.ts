import { PerfilPacientePort } from '../../../../shared/domain/ports/perfil-paciente.port';
import { RelojPort } from '../../../../shared/domain/ports/reloj.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Cita, DatosNuevaCita } from '../../domain/entities/cita.entity';
import {
  BeneficiarioNoDeclaradoError,
  PacienteSinPerfilError,
  ReservaParaOtroPacienteError,
} from '../../domain/errors/citas.errors';
import { CitaRepositoryPort } from '../../domain/ports/cita.repository.port';
import type { TriajeDeCitaPort } from '../../domain/ports/triaje-de-cita.port';
import { EstadoCita } from '../../domain/value-objects/estado-cita.vo';
import { RangoHorario } from '../../domain/value-objects/rango-horario.vo';
import { AgendarCitaUseCase } from './agendar-cita.use-case';

import type { NotificadorPort } from '../../../../shared/domain/ports/notificador.port';

/** El notificador de las pruebas: no escribe nada y registra lo que se le pide. */
const avisosEspia = (): jest.Mocked<NotificadorPort> => ({
  encolar: jest.fn().mockResolvedValue(undefined),
});
import { ExpirarReservasVencidasUseCase } from './expirar-reservas-vencidas.use-case';
import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

/*
  PRUEBAS DE LA FASE 4 EN LA CAPA DE APLICACION.

  Con dobles en memoria, no contra la base. Lo que se verifica aqui es la DECISION
  del caso de uso —para quien se crea la cita, en que estado nace y con que
  retencion— que es exactamente lo que un 201 no permite ver. Que la fila se escriba
  bien lo comprueba la E2E.
*/

const UUID_PACIENTE_PROPIO = '11111111-1111-4111-8111-111111111111';
const UUID_PACIENTE_AJENO = '22222222-2222-4222-8222-222222222222';
const UUID_USUARIO = '33333333-3333-4333-8333-333333333333';
const UUID_DOCTOR = '44444444-4444-4444-8444-444444444444';
const UUID_TRATAMIENTO = '55555555-5555-4555-8555-555555555555';

const AHORA = new Date('2027-03-15T13:00:00.000Z');
const HORA = 3_600_000;

const relojFijo = (instante: Date = AHORA): RelojPort => ({
  ahora: () => instante,
});

/**
 * Estas pruebas no vinculan triaje: si el caso de uso consultara el puerto, es
 * que algo cambio sin que nadie lo pidiera.
 */
const triajeSinConsultar = (): TriajeDeCitaPort => ({
  titularDeLaSesion: () => {
    throw new Error('no se vincula triaje en estas pruebas');
  },
  resumenesClinicos: () => {
    throw new Error('no se usa en estas pruebas');
  },
});

const perfilQueResuelve = (
  pacienteId: string | null,
): PerfilPacientePort => ({
  resolverPacienteIdPorUsuario: () => Promise.resolve(pacienteId),
});

/** Repositorio que solo recuerda con que datos se le llamo. */
const repositorioEspia = () => {
  const recibido: DatosNuevaCita[] = [];
  let aExpirar = 0;

  const repo: CitaRepositoryPort = {
    crear: (datos: DatosNuevaCita) => {
      recibido.push(datos);

      return Promise.resolve(
        Cita.reconstituir({
          id: '66666666-6666-4666-8666-666666666666',
          pacienteId: datos.pacienteId,
          doctorId: datos.doctorId,
          tipoTratamientoId: datos.tipoTratamientoId,
          triajeSesionId: datos.triajeSesionId,
          rango: datos.rango,
          estado: datos.estado ?? EstadoCita.AGENDADA,
          reservaExpiraEn: datos.reservaExpiraEn,
          creadoPor: datos.creadoPor,
          creadoEn: AHORA,
        }),
      );
    },
    buscarPorId: () => Promise.resolve(null),
    listar: () =>
      Promise.resolve({ items: [], total: 0, pagina: 1, tamanoPagina: 10 }),
    historialDeAsistencia: () => Promise.resolve([]),
    actualizarEstado: () => {
      throw new Error('no se usa en estas pruebas');
    },
    expirarReservasVencidas: () => Promise.resolve(aExpirar),
  };

  return {
    repo,
    recibido,
    fijarAExpirar: (n: number) => {
      aExpirar = n;
    },
  };
};

const comandoBase = {
  doctorId: UUID_DOCTOR,
  tipoTratamientoId: UUID_TRATAMIENTO,
  // Dentro de 6 h: lejos de la frontera de 2 h de RN-03.
  fechaHoraInicio: new Date(AHORA.getTime() + 6 * HORA).toISOString(),
  fechaHoraFin: new Date(AHORA.getTime() + 6 * HORA + 30 * 60_000).toISOString(),
};

const paciente: Solicitante = {
  usuarioId: UUID_USUARIO,
  rol: RolUsuario.PACIENTE,
};
const recepcion: Solicitante = {
  usuarioId: UUID_USUARIO,
  rol: RolUsuario.RECEPCIONISTA,
};

describe('AgendarCitaUseCase — el paciente reserva (RF-07, RN-05)', () => {
  it('la cita del paciente nace RESERVADA, no AGENDADA', async () => {
    const espia = repositorioEspia();
    const caso = new AgendarCitaUseCase(
      espia.repo,
      perfilQueResuelve(UUID_PACIENTE_PROPIO),
      relojFijo(),
      triajeSinConsultar(),
      avisosEspia(),
    );

    const cita = await caso.ejecutar(comandoBase, paciente);

    expect(cita.estado).toBe(EstadoCita.RESERVADA);
    expect(espia.recibido[0].estado).toBe(EstadoCita.RESERVADA);
  });

  /*
    EL CHECK DEL MOTOR EXIGE QUE UNA RESERVADA LLEVE VENCIMIENTO.

    Si el caso de uso enviara el estado sin el plazo, el INSERT fallaria con 23514.
    Esta prueba fija que los dos campos viajan juntos SIEMPRE.
  */
  it('lleva reservaExpiraEn, que es lo que el CHECK del motor exige', async () => {
    const espia = repositorioEspia();
    const caso = new AgendarCitaUseCase(
      espia.repo,
      perfilQueResuelve(UUID_PACIENTE_PROPIO),
      relojFijo(),
      triajeSinConsultar(),
      avisosEspia(),
    );

    await caso.ejecutar(comandoBase, paciente);

    expect(espia.recibido[0].reservaExpiraEn).toBeInstanceOf(Date);
  });

  it('el plazo es 2 h antes del inicio cuando la cita esta a 6 h', async () => {
    const espia = repositorioEspia();
    const caso = new AgendarCitaUseCase(
      espia.repo,
      perfilQueResuelve(UUID_PACIENTE_PROPIO),
      relojFijo(),
      triajeSinConsultar(),
      avisosEspia(),
    );

    const cita = await caso.ejecutar(comandoBase, paciente);
    const inicio = new Date(comandoBase.fechaHoraInicio);

    expect(cita.reservaExpiraEn?.getTime()).toBe(inicio.getTime() - 2 * HORA);
  });

  it('el plazo es de 24 h cuando la cita esta lejos', async () => {
    const espia = repositorioEspia();
    const caso = new AgendarCitaUseCase(
      espia.repo,
      perfilQueResuelve(UUID_PACIENTE_PROPIO),
      relojFijo(),
      triajeSinConsultar(),
      avisosEspia(),
    );

    const lejos = {
      ...comandoBase,
      fechaHoraInicio: new Date(AHORA.getTime() + 30 * 24 * HORA).toISOString(),
      fechaHoraFin: new Date(
        AHORA.getTime() + 30 * 24 * HORA + 30 * 60_000,
      ).toISOString(),
    };

    const cita = await caso.ejecutar(lejos, paciente);

    expect(cita.reservaExpiraEn?.getTime()).toBe(AHORA.getTime() + 24 * HORA);
  });

  /*
    RN-03, IMPUESTA SIN COMPROBARLA APARTE.

    Sale de la propia regla de retencion: si faltan menos de 2 h no hay plazo
    posible, luego no hay reserva posible. Y no se escribe nada.
  */
  it('rechaza reservar con menos de 2 h de anticipacion (RN-03)', async () => {
    const espia = repositorioEspia();
    const caso = new AgendarCitaUseCase(
      espia.repo,
      perfilQueResuelve(UUID_PACIENTE_PROPIO),
      relojFijo(),
      triajeSinConsultar(),
      avisosEspia(),
    );

    const inminente = {
      ...comandoBase,
      fechaHoraInicio: new Date(AHORA.getTime() + 30 * 60_000).toISOString(),
      fechaHoraFin: new Date(AHORA.getTime() + 60 * 60_000).toISOString(),
    };

    await expect(caso.ejecutar(inminente, paciente)).rejects.toThrow(
      ValorInvalidoError,
    );
    expect(espia.recibido).toHaveLength(0);
  });
});

describe('AgendarCitaUseCase — asignacion forzosa del expediente', () => {
  it('impone el expediente del token cuando el paciente no lo envia', async () => {
    const espia = repositorioEspia();
    const caso = new AgendarCitaUseCase(
      espia.repo,
      perfilQueResuelve(UUID_PACIENTE_PROPIO),
      relojFijo(),
      triajeSinConsultar(),
      avisosEspia(),
    );

    await caso.ejecutar(comandoBase, paciente);

    expect(espia.recibido[0].pacienteId).toBe(UUID_PACIENTE_PROPIO);
  });

  it('acepta que el paciente envie su propio expediente', async () => {
    const espia = repositorioEspia();
    const caso = new AgendarCitaUseCase(
      espia.repo,
      perfilQueResuelve(UUID_PACIENTE_PROPIO),
      relojFijo(),
      triajeSinConsultar(),
      avisosEspia(),
    );

    await caso.ejecutar(
      { ...comandoBase, pacienteId: UUID_PACIENTE_PROPIO },
      paciente,
    );

    expect(espia.recibido[0].pacienteId).toBe(UUID_PACIENTE_PROPIO);
  });

  /*
    LA PRUEBA CENTRAL DE LA APERTURA AL PACIENTE.

    Un expediente ajeno se RECHAZA, y no se ignora en silencio. Si se ignorara, el
    paciente acabaria con una cita a su nombre creyendo haberla pedido para otro, y
    lo descubriria el dia que no se presentara.
  */
  it('rechaza con 403 si el paciente declara un expediente ajeno', async () => {
    const espia = repositorioEspia();
    const caso = new AgendarCitaUseCase(
      espia.repo,
      perfilQueResuelve(UUID_PACIENTE_PROPIO),
      relojFijo(),
      triajeSinConsultar(),
      avisosEspia(),
    );

    await expect(
      caso.ejecutar(
        { ...comandoBase, pacienteId: UUID_PACIENTE_AJENO },
        paciente,
      ),
    ).rejects.toThrow(ReservaParaOtroPacienteError);

    expect(espia.recibido).toHaveLength(0);
  });

  it('rechaza si la cuenta de paciente no tiene ficha dada de alta', async () => {
    const espia = repositorioEspia();
    const caso = new AgendarCitaUseCase(
      espia.repo,
      perfilQueResuelve(null),
      relojFijo(),
      triajeSinConsultar(),
      avisosEspia(),
    );

    await expect(caso.ejecutar(comandoBase, paciente)).rejects.toThrow(
      PacienteSinPerfilError,
    );
    expect(espia.recibido).toHaveLength(0);
  });
});

describe('AgendarCitaUseCase — recepcion no cambia de comportamiento', () => {
  it('la cita de recepcion nace AGENDADA, sin estado explicito ni retencion', async () => {
    const espia = repositorioEspia();
    const caso = new AgendarCitaUseCase(
      espia.repo,
      perfilQueResuelve(UUID_PACIENTE_PROPIO),
      relojFijo(),
      triajeSinConsultar(),
      avisosEspia(),
    );

    const cita = await caso.ejecutar(
      { ...comandoBase, pacienteId: UUID_PACIENTE_AJENO },
      recepcion,
    );

    // No envia `estado`: deja actuar al DEFAULT de la columna.
    expect(espia.recibido[0].estado).toBeUndefined();
    expect(espia.recibido[0].reservaExpiraEn).toBeUndefined();
    expect(cita.estado).toBe(EstadoCita.AGENDADA);
  });

  it('recepcion SI puede agendar para cualquier expediente', async () => {
    const espia = repositorioEspia();
    const caso = new AgendarCitaUseCase(
      espia.repo,
      perfilQueResuelve(UUID_PACIENTE_PROPIO),
      relojFijo(),
      triajeSinConsultar(),
      avisosEspia(),
    );

    await caso.ejecutar(
      { ...comandoBase, pacienteId: UUID_PACIENTE_AJENO },
      recepcion,
    );

    expect(espia.recibido[0].pacienteId).toBe(UUID_PACIENTE_AJENO);
  });

  /*
    RECEPCION NO PASA POR LA FRONTERA DE 2 H.

    Es deliberado: el paciente ya esta delante del mostrador y no hay nada que
    retener. RN-03 regula el autoservicio, no la atencion presencial.
  */
  it('recepcion puede agendar una cita inminente', async () => {
    const espia = repositorioEspia();
    const caso = new AgendarCitaUseCase(
      espia.repo,
      perfilQueResuelve(UUID_PACIENTE_PROPIO),
      relojFijo(),
      triajeSinConsultar(),
      avisosEspia(),
    );

    const inminente = {
      ...comandoBase,
      pacienteId: UUID_PACIENTE_AJENO,
      fechaHoraInicio: new Date(AHORA.getTime() + 10 * 60_000).toISOString(),
      fechaHoraFin: new Date(AHORA.getTime() + 40 * 60_000).toISOString(),
    };

    await expect(caso.ejecutar(inminente, recepcion)).resolves.toBeDefined();
  });

  it('rechaza con 400 si recepcion no declara el beneficiario', async () => {
    const espia = repositorioEspia();
    const caso = new AgendarCitaUseCase(
      espia.repo,
      perfilQueResuelve(UUID_PACIENTE_PROPIO),
      relojFijo(),
      triajeSinConsultar(),
      avisosEspia(),
    );

    await expect(caso.ejecutar(comandoBase, recepcion)).rejects.toThrow(
      BeneficiarioNoDeclaradoError,
    );
    expect(espia.recibido).toHaveLength(0);
  });

  it('`creadoPor` es siempre el usuario del token, no el paciente', async () => {
    const espia = repositorioEspia();
    const caso = new AgendarCitaUseCase(
      espia.repo,
      perfilQueResuelve(UUID_PACIENTE_PROPIO),
      relojFijo(),
      triajeSinConsultar(),
      avisosEspia(),
    );

    await caso.ejecutar(comandoBase, paciente);

    expect(espia.recibido[0].creadoPor).toBe(UUID_USUARIO);
    expect(espia.recibido[0].pacienteId).not.toBe(UUID_USUARIO);
  });
});

describe('ExpirarReservasVencidasUseCase — el barrido (RN-05)', () => {
  it('devuelve cuantas reservas expiro', async () => {
    const espia = repositorioEspia();
    espia.fijarAExpirar(3);

    const caso = new ExpirarReservasVencidasUseCase(espia.repo, relojFijo());

    await expect(caso.ejecutar()).resolves.toBe(3);
  });

  it('una pasada sin trabajo devuelve 0 y no falla', async () => {
    const espia = repositorioEspia();
    espia.fijarAExpirar(0);

    const caso = new ExpirarReservasVencidasUseCase(espia.repo, relojFijo());

    await expect(caso.ejecutar()).resolves.toBe(0);
  });

  /*
    EL BARRIDO COMPARA CONTRA EL RELOJ INYECTADO, no contra la hora real.

    Es lo que permite probarlo sin esperar y lo que permite a la E2E crear una
    reserva ya vencida y verla desaparecer de la oferta.
  */
  it('pasa al repositorio el instante que da el reloj', async () => {
    const espia = repositorioEspia();
    let recibido: Date | undefined;

    const repo: CitaRepositoryPort = {
      ...espia.repo,
      expirarReservasVencidas: (ahora: Date) => {
        recibido = ahora;
        return Promise.resolve(1);
      },
    };

    const momento = new Date('2027-06-01T09:00:00.000Z');
    await new ExpirarReservasVencidasUseCase(repo, relojFijo(momento)).ejecutar();

    expect(recibido?.toISOString()).toBe('2027-06-01T09:00:00.000Z');
  });
});

// ---------------------------------------------------------------------------
describe('AgendarCitaUseCase — el correo «Cita Reservada - Pago Pendiente»', () => {
  it('la reserva del paciente avisa RESERVA_REGISTRADA de la cita creada', async () => {
    const avisos = avisosEspia();
    const caso = new AgendarCitaUseCase(
      repositorioEspia().repo,
      perfilQueResuelve(UUID_PACIENTE_PROPIO),
      relojFijo(),
      triajeSinConsultar(),
      avisos,
    );

    const cita = await caso.ejecutar(comandoBase, paciente);

    expect(avisos.encolar).toHaveBeenCalledTimes(1);
    expect(avisos.encolar).toHaveBeenCalledWith({
      tipo: 'RESERVA_REGISTRADA',
      citaId: cita.id,
    });
  });

  it('una cita que agenda recepcion NO pide pago: avisa CITA_AGENDADA al paciente', async () => {
    const avisos = avisosEspia();
    const caso = new AgendarCitaUseCase(
      repositorioEspia().repo,
      perfilQueResuelve(UUID_PACIENTE_PROPIO),
      relojFijo(),
      triajeSinConsultar(),
      avisos,
    );

    const cita = await caso.ejecutar(
      { ...comandoBase, pacienteId: UUID_PACIENTE_AJENO },
      recepcion,
    );

    // Nace firme: nada de «pago pendiente», pero el paciente se entera.
    expect(avisos.encolar).toHaveBeenCalledTimes(1);
    expect(avisos.encolar).toHaveBeenCalledWith({
      tipo: 'CITA_AGENDADA',
      citaId: cita.id,
      actorRol: recepcion.rol,
    });
  });

  it('si la reserva falla, no se avisa de nada', async () => {
    const avisos = avisosEspia();
    const caso = new AgendarCitaUseCase(
      repositorioEspia().repo,
      perfilQueResuelve(null),
      relojFijo(),
      triajeSinConsultar(),
      avisos,
    );

    await expect(caso.ejecutar(comandoBase, paciente)).rejects.toBeDefined();
    expect(avisos.encolar).not.toHaveBeenCalled();
  });
});
