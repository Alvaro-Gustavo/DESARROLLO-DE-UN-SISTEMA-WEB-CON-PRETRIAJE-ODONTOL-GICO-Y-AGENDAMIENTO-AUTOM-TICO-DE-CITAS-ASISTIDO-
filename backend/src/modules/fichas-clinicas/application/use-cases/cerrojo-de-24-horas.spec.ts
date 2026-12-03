import { RelojPort } from '../../../../shared/domain/ports/reloj.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { FichaClinica } from '../../domain/entities/ficha-clinica.entity';
import { OdontogramaPieza } from '../../domain/entities/odontograma-pieza.entity';
import {
  FichaClinicaNoEncontradaError,
  PeriodoDeEdicionExpiradoError,
} from '../../domain/errors/fichas-clinicas.errors';
import { FichaClinicaRepositoryPort } from '../../domain/ports/ficha-clinica.repository.port';
import { EstadoPieza } from '../../domain/value-objects/estado-pieza.vo';
import { RegistrarEstadoPiezaUseCase } from './registrar-estado-pieza.use-case';

/*
  QUE SE PRUEBA: el cerrojo de 24 horas sobre las anotaciones de odontograma.
  Pasado ese plazo una ficha no admite piezas nuevas (403), y el limite se
  evalua con el reloj inyectado, no con `new Date()`, para poder fijarlo.
*/

const FICHA = '11111111-1111-4111-8111-111111111111';
const DOCTOR = '22222222-2222-4222-8222-222222222222';
const OTRO_DOCTOR = '33333333-3333-4333-8333-333333333333';
const CREADA = new Date('2026-10-09T10:00:00.000Z');
const HORA = 3_600_000;

const ficha = (doctorId = DOCTOR): FichaClinica =>
  FichaClinica.reconstituir({
    id: FICHA,
    pacienteId: '44444444-4444-4444-8444-444444444444',
    doctorId,
    citaId: null,
    diagnostico: 'Control',
    notas: null,
    creadoEn: CREADA,
  });

function montar(ahora: Date, doctorDeLaFicha = DOCTOR) {
  let escrituras = 0;
  const repo = {
    buscarPorId: () => Promise.resolve(ficha(doctorDeLaFicha)),
    agregarPieza: () => {
      escrituras += 1;
      return Promise.resolve({} as OdontogramaPieza);
    },
  } as unknown as FichaClinicaRepositoryPort;
  const reloj: RelojPort = { ahora: () => ahora };

  const caso = new RegistrarEstadoPiezaUseCase(
    repo,
    { resolverDoctorIdPorUsuario: () => Promise.resolve(DOCTOR) },
    reloj,
  );

  return { caso, escrituras: () => escrituras };
}

const odontologo: Solicitante = { usuarioId: 'u', rol: RolUsuario.ODONTOLOGO };
const comando = {
  fichaClinicaId: FICHA,
  numeroPieza: 26,
  estado: EstadoPieza.OBTURADA,
  observacion: null,
};

describe('Cerrojo de 24 horas de las anotaciones', () => {
  it('dentro del plazo (23 h 59 min) se anota', async () => {
    const { caso, escrituras } = montar(
      new Date(CREADA.getTime() + 24 * HORA - 60_000),
    );

    await caso.ejecutar(comando, odontologo);

    expect(escrituras()).toBe(1);
  });

  it('a las 24 h exactas ya no: 403 y no se escribe', async () => {
    const { caso, escrituras } = montar(new Date(CREADA.getTime() + 24 * HORA));

    await expect(caso.ejecutar(comando, odontologo)).rejects.toBeInstanceOf(
      PeriodoDeEdicionExpiradoError,
    );
    expect(escrituras()).toBe(0);
  });

  it('dias despues, igual', async () => {
    const { caso } = montar(new Date(CREADA.getTime() + 30 * 24 * HORA));

    await expect(caso.ejecutar(comando, odontologo)).rejects.toBeInstanceOf(
      PeriodoDeEdicionExpiradoError,
    );
  });

  it('la ficha ajena sigue siendo 404 aunque este vencida: no se revela su edad', async () => {
    const { caso } = montar(
      new Date(CREADA.getTime() + 30 * 24 * HORA),
      OTRO_DOCTOR,
    );

    await expect(caso.ejecutar(comando, odontologo)).rejects.toBeInstanceOf(
      FichaClinicaNoEncontradaError,
    );
  });

  it('un creadoEn por delante del reloj se trata como recien creada', () => {
    expect(
      ficha().admiteAnotacionesEn(new Date(CREADA.getTime() - 5 * 60_000)),
    ).toBe(true);
  });
});
