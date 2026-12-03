import { PerfilDoctorPort } from '../../../shared/domain/ports/perfil-doctor.port';
import { PerfilPacientePort } from '../../../shared/domain/ports/perfil-paciente.port';
import { RelojPort } from '../../../shared/domain/ports/reloj.port';
import { Solicitante } from '../../../shared/domain/solicitante';
import { RolUsuario } from '../../auth/domain/entities/usuario.entity';
import { Cita, DatosNuevaCita } from '../domain/entities/cita.entity';
import {
  AgendarReservaSinPagoError,
  CitaNoEncontradaError,
  TriajeDeCitaNoEncontradoError,
} from '../domain/errors/citas.errors';
import { CitaRepositoryPort } from '../domain/ports/cita.repository.port';
import {
  ResumenClinicoDeTriaje,
  TriajeDeCitaPort,
} from '../domain/ports/triaje-de-cita.port';
import { EstadoCita } from '../domain/value-objects/estado-cita.vo';
import { RangoHorario } from '../domain/value-objects/rango-horario.vo';
import { aCitaRespuesta } from '../presentation/cita.respuesta';
import { AgendarCitaUseCase } from './use-cases/agendar-cita.use-case';
import { CambiarEstadoCitaUseCase } from './use-cases/cambiar-estado-cita.use-case';
import { ObtenerCitaUseCase } from './use-cases/obtener-cita.use-case';
import { VistaClinicaDeCitas } from './vista-clinica-de-citas';

/*
  QUE SE PRUEBA: las tres piezas del aislamiento clinico de la agenda.

    1. Quien ve el triaje a traves de la cita: solo el odontologo, y solo de las
       suyas — y para el resto, `triaje_sesiones` NI SE CONSULTA.
    2. Que una cita no pueda vincular el triaje de otra persona.
    3. Que una reserva no pueda agendarse sin pasar por la confirmacion de pago.
    4. Que un odontologo no alcance la cita de un colega (agenda propia).
*/

const AHORA = new Date('2027-03-15T13:00:00.000Z');
const HORA = 3_600_000;
const DOCTOR_PROPIO = '44444444-4444-4444-8444-444444444444';
const DOCTOR_AJENO = '77777777-7777-4777-8777-777777777777';
const PACIENTE = '11111111-1111-4111-8111-111111111111';
const OTRO_PACIENTE = '22222222-2222-4222-8222-222222222222';
const USUARIO = '33333333-3333-4333-8333-333333333333';
const TRIAJE = '88888888-8888-4888-8888-888888888888';

const RESUMEN: ResumenClinicoDeTriaje = {
  referencia: TRIAJE,
  descripcionOriginal: 'Me duele una muela desde ayer.\nNo pude dormir.',
  urgencia: 'ALTA',
  especialidadSugerida: 'ENDODONCIA',
  razonamientoOrientativo:
    'Dolor agudo tras un golpe: conviene valorarlo pronto.',
  clasificadoEn: AHORA,
};

const como = (rol: RolUsuario): Solicitante => ({ usuarioId: USUARIO, rol });

function cita(
  id: string,
  cambios: Partial<{
    doctorId: string;
    triajeSesionId: string;
    estado: EstadoCita;
  }> = {},
): Cita {
  return Cita.reconstituir({
    id,
    pacienteId: PACIENTE,
    doctorId: cambios.doctorId ?? DOCTOR_PROPIO,
    tipoTratamientoId: '55555555-5555-4555-8555-555555555555',
    triajeSesionId: cambios.triajeSesionId,
    rango: RangoHorario.desdePersistencia(
      new Date(AHORA.getTime() + 6 * HORA),
      new Date(AHORA.getTime() + 7 * HORA),
    ),
    estado: cambios.estado ?? EstadoCita.AGENDADA,
    creadoPor: USUARIO,
    creadoEn: AHORA,
  });
}

/** Puerto que cuenta cuantas veces se consulto `triaje_sesiones`. */
function triajeEspia(titular: { pacienteId: string | null } | null = null) {
  const consultas: string[][] = [];
  const port: TriajeDeCitaPort = {
    titularDeLaSesion: () => Promise.resolve(titular),
    resumenesClinicos: (ids) => {
      consultas.push([...ids]);
      return Promise.resolve(new Map(ids.map((id) => [id, RESUMEN])));
    },
  };
  return { port, consultas };
}

const doctorQueEs = (doctorId: string | null): PerfilDoctorPort => ({
  resolverDoctorIdPorUsuario: () => Promise.resolve(doctorId),
});

/** Notificador que no hace nada: estas pruebas miran la autorizacion. */
const sinAvisos = { encolar: (): Promise<void> => Promise.resolve() };

describe('VistaClinicaDeCitas — quien ve el triaje en la agenda', () => {
  const citas = [
    cita('c-propia', { triajeSesionId: TRIAJE }),
    cita('c-ajena', { triajeSesionId: TRIAJE, doctorId: DOCTOR_AJENO }),
    cita('c-sin-triaje'),
  ];

  it.each([
    RolUsuario.RECEPCIONISTA,
    RolUsuario.SUPERADMIN,
    RolUsuario.PACIENTE,
  ])('%s: mapa vacio y triaje_sesiones SIN CONSULTAR', async (rol) => {
    const { port, consultas } = triajeEspia();
    const vista = new VistaClinicaDeCitas(port, doctorQueEs(DOCTOR_PROPIO));

    const resumenes = await vista.resumenesPara(citas, como(rol));

    expect(resumenes.size).toBe(0);
    // Lo central: el dato clinico no se cargo, no solo no se devolvio.
    expect(consultas).toHaveLength(0);
  });

  it('el odontologo ve el triaje de SUS citas y no el de las de otro', async () => {
    const { port, consultas } = triajeEspia();
    const vista = new VistaClinicaDeCitas(port, doctorQueEs(DOCTOR_PROPIO));

    const resumenes = await vista.resumenesPara(
      citas,
      como(RolUsuario.ODONTOLOGO),
    );

    expect([...resumenes.keys()]).toEqual(['c-propia']);
    expect(consultas).toEqual([[TRIAJE]]);
  });

  it('un odontologo sin perfil de doctor no ve ningun triaje', async () => {
    const { port, consultas } = triajeEspia();
    const vista = new VistaClinicaDeCitas(port, doctorQueEs(null));

    const resumenes = await vista.resumenesPara(
      citas,
      como(RolUsuario.ODONTOLOGO),
    );

    expect(resumenes.size).toBe(0);
    expect(consultas).toHaveLength(0);
  });
});

describe('aCitaRespuesta — la clave `triaje` solo existe si hay resumen', () => {
  it('sin resumen, el JSON no tiene la clave, ni siquiera como null', () => {
    const json = JSON.parse(
      JSON.stringify(aCitaRespuesta(cita('c', { triajeSesionId: TRIAJE }))),
    );

    expect(json).not.toHaveProperty('triaje');
    expect(JSON.stringify(json)).not.toMatch(
      /urgencia|razonamiento|especialidadSugerida/,
    );
  });

  it('el odontólogo recibe el motivo exacto, la referencia y la orientación', () => {
    const json = JSON.parse(JSON.stringify(aCitaRespuesta(cita('c'), RESUMEN)));

    expect(json.triaje).toEqual({
      referencia: TRIAJE,
      descripcionOriginal: RESUMEN.descripcionOriginal,
      urgencia: 'ALTA',
      especialidadSugerida: 'ENDODONCIA',
      razonamientoOrientativo: RESUMEN.razonamientoOrientativo,
      clasificadoEn: AHORA.toISOString(),
    });
    expect(json.triaje).not.toHaveProperty('motivo');
  });
});

describe('AgendarCitaUseCase — titularidad del triaje vinculado', () => {
  const repo: CitaRepositoryPort = {
    crear: (datos: DatosNuevaCita) =>
      Promise.resolve(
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
      ),
    buscarPorId: () => Promise.resolve(null),
    listar: () =>
      Promise.resolve({ items: [], total: 0, pagina: 1, tamanoPagina: 10 }),
    historialDeAsistencia: () => Promise.resolve([]),
    actualizarEstado: () => {
      throw new Error('no se usa');
    },
    expirarReservasVencidas: () => Promise.resolve(0),
  };
  const perfil: PerfilPacientePort = {
    resolverPacienteIdPorUsuario: () => Promise.resolve(PACIENTE),
  };
  const reloj: RelojPort = { ahora: () => AHORA };
  const comando = {
    doctorId: DOCTOR_PROPIO,
    tipoTratamientoId: '55555555-5555-4555-8555-555555555555',
    triajeSesionId: TRIAJE,
    fechaHoraInicio: new Date(AHORA.getTime() + 6 * HORA).toISOString(),
    fechaHoraFin: new Date(AHORA.getTime() + 7 * HORA).toISOString(),
  };
  const agendar = (titular: { pacienteId: string | null } | null) =>
    new AgendarCitaUseCase(repo, perfil, reloj, triajeEspia(titular).port, {
      encolar: () => Promise.resolve(),
    });

  it('el paciente vincula SU propio triaje y la cita lo lleva', async () => {
    const creada = await agendar({ pacienteId: PACIENTE }).ejecutar(
      comando,
      como(RolUsuario.PACIENTE),
    );

    expect(creada.triajeSesionId).toBe(TRIAJE);
    expect(creada.estado).toBe(EstadoCita.RESERVADA);
  });

  it('el triaje de OTRO paciente se rechaza como inexistente', async () => {
    await expect(
      agendar({ pacienteId: OTRO_PACIENTE }).ejecutar(
        comando,
        como(RolUsuario.PACIENTE),
      ),
    ).rejects.toBeInstanceOf(TriajeDeCitaNoEncontradoError);
  });

  it('un triaje que no existe da el MISMO error: no se distingue', async () => {
    await expect(
      agendar(null).ejecutar(comando, como(RolUsuario.PACIENTE)),
    ).rejects.toBeInstanceOf(TriajeDeCitaNoEncontradoError);
  });

  it('el paciente no puede vincular una sesion anonima', async () => {
    await expect(
      agendar({ pacienteId: null }).ejecutar(
        comando,
        como(RolUsuario.PACIENTE),
      ),
    ).rejects.toBeInstanceOf(TriajeDeCitaNoEncontradoError);
  });

  it('recepcion SI vincula una sesion anonima: el triaje por telefono', async () => {
    const creada = await agendar({ pacienteId: null }).ejecutar(
      { ...comando, pacienteId: PACIENTE },
      como(RolUsuario.RECEPCIONISTA),
    );

    expect(creada.triajeSesionId).toBe(TRIAJE);
  });
});

describe('CambiarEstadoCitaUseCase — una reserva no se agenda sin pago', () => {
  const repoCon = (existente: Cita): CitaRepositoryPort => ({
    crear: () => {
      throw new Error('no se usa');
    },
    buscarPorId: () => Promise.resolve(existente),
    listar: () =>
      Promise.resolve({ items: [], total: 0, pagina: 1, tamanoPagina: 10 }),
    historialDeAsistencia: () => Promise.resolve([]),
    actualizarEstado: (c: Cita) => Promise.resolve(c),
    expirarReservasVencidas: () => Promise.resolve(0),
  });

  it('RESERVADA -> AGENDADA por el cambio generico se rechaza', async () => {
    const reservada = cita('r', { estado: EstadoCita.RESERVADA });

    await expect(
      new CambiarEstadoCitaUseCase(
        repoCon(reservada),
        doctorQueEs(null),
        sinAvisos,
      ).ejecutar('r', { estado: 'AGENDADA' }, como(RolUsuario.RECEPCIONISTA)),
    ).rejects.toBeInstanceOf(AgendarReservaSinPagoError);
  });

  it('cancelar avisa al paciente y a recepcion, diciendo quien lo hizo', async () => {
    const agendada = cita('a', { estado: EstadoCita.AGENDADA });
    const avisos = { encolar: jest.fn().mockResolvedValue(undefined) };

    await new CambiarEstadoCitaUseCase(
      repoCon(agendada),
      doctorQueEs(null),
      avisos,
    ).ejecutar('a', { estado: 'CANCELADA' }, como(RolUsuario.RECEPCIONISTA));

    expect(avisos.encolar).toHaveBeenCalledWith({
      tipo: 'CITA_CANCELADA',
      citaId: 'a',
      actorRol: RolUsuario.RECEPCIONISTA,
    });
  });

  it('cancelar una reserva sigue permitido por el cambio generico', async () => {
    const reservada = cita('r', { estado: EstadoCita.RESERVADA });

    const resultado = await new CambiarEstadoCitaUseCase(
      repoCon(reservada),
      doctorQueEs(null),
      sinAvisos,
    ).ejecutar('r', { estado: 'CANCELADA' }, como(RolUsuario.RECEPCIONISTA));

    expect(resultado.estado).toBe(EstadoCita.CANCELADA);
  });
});

/*
  AGENDA PROPIA: un odontologo opera sobre SUS citas. La lectura y el cambio de
  estado de la cita de un colega responden lo mismo que una cita inexistente.
*/
describe('Cita individual — el odontologo solo alcanza la suya', () => {
  const repoCon = (existente: Cita): CitaRepositoryPort => ({
    crear: () => {
      throw new Error('no se usa');
    },
    buscarPorId: () => Promise.resolve(existente),
    listar: () =>
      Promise.resolve({ items: [], total: 0, pagina: 1, tamanoPagina: 10 }),
    historialDeAsistencia: () => Promise.resolve([]),
    actualizarEstado: (c: Cita) => Promise.resolve(c),
    expirarReservasVencidas: () => Promise.resolve(0),
  });

  const ajena = cita('c-ajena', { doctorId: DOCTOR_AJENO });
  const propia = cita('c-propia', { doctorId: DOCTOR_PROPIO });

  it('GET de la cita de un colega: 404, como si no existiera', async () => {
    await expect(
      new ObtenerCitaUseCase(repoCon(ajena), doctorQueEs(DOCTOR_PROPIO), {
        resolverPacienteIdPorUsuario: () => Promise.resolve(PACIENTE),
      }).ejecutar('c-ajena', como(RolUsuario.ODONTOLOGO)),
    ).rejects.toBeInstanceOf(CitaNoEncontradaError);
  });

  it('GET de la propia: se entrega', async () => {
    const leida = await new ObtenerCitaUseCase(
      repoCon(propia),
      doctorQueEs(DOCTOR_PROPIO),
      { resolverPacienteIdPorUsuario: () => Promise.resolve(PACIENTE) },
    ).ejecutar('c-propia', como(RolUsuario.ODONTOLOGO));

    expect(leida.id).toBe('c-propia');
  });

  it('odontologo SIN perfil: ninguna cita es suya', async () => {
    await expect(
      new ObtenerCitaUseCase(repoCon(propia), doctorQueEs(null), {
        resolverPacienteIdPorUsuario: () => Promise.resolve(PACIENTE),
      }).ejecutar('c-propia', como(RolUsuario.ODONTOLOGO)),
    ).rejects.toBeInstanceOf(CitaNoEncontradaError);
  });

  it('recepcion sigue leyendo la de cualquier odontologo', async () => {
    const leida = await new ObtenerCitaUseCase(
      repoCon(ajena),
      doctorQueEs(null),
      { resolverPacienteIdPorUsuario: () => Promise.resolve(PACIENTE) },
    ).ejecutar('c-ajena', como(RolUsuario.RECEPCIONISTA));

    expect(leida.doctorId).toBe(DOCTOR_AJENO);
  });

  it('el paciente consulta su cita y recibe 404 para una ficha ajena o ausente', async () => {
    const construir = (id: string | null) =>
      new ObtenerCitaUseCase(repoCon(propia), doctorQueEs(null), {
        resolverPacienteIdPorUsuario: () => Promise.resolve(id),
      });
    expect(
      (
        await construir(PACIENTE).ejecutar(
          'c-propia',
          como(RolUsuario.PACIENTE),
        )
      ).id,
    ).toBe('c-propia');
    await expect(
      construir(OTRO_PACIENTE).ejecutar('c-propia', como(RolUsuario.PACIENTE)),
    ).rejects.toBeInstanceOf(CitaNoEncontradaError);
    await expect(
      construir(null).ejecutar('c-propia', como(RolUsuario.PACIENTE)),
    ).rejects.toBeInstanceOf(CitaNoEncontradaError);
  });

  it('cambiar el estado de la cita de un colega: 404 y no se escribe', async () => {
    let escrituras = 0;
    const repo = {
      ...repoCon(ajena),
      actualizarEstado: (c: Cita) => {
        escrituras += 1;
        return Promise.resolve(c);
      },
    };

    await expect(
      new CambiarEstadoCitaUseCase(
        repo,
        doctorQueEs(DOCTOR_PROPIO),
        sinAvisos,
      ).ejecutar(
        'c-ajena',
        { estado: 'CANCELADA' },
        como(RolUsuario.ODONTOLOGO),
      ),
    ).rejects.toBeInstanceOf(CitaNoEncontradaError);
    expect(escrituras).toBe(0);
  });
});
