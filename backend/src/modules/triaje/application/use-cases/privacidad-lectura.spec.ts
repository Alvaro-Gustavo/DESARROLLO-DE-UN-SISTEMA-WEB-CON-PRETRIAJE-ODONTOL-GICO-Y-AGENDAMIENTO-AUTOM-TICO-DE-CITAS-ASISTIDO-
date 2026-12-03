import { ObtenerSesionTriajeUseCase } from './obtener-sesion-triaje.use-case';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { TriajeRepositoryPort } from '../../domain/ports/triaje.repository.port';
import { ROLES_QUE_CLASIFICAN, ROLES_QUE_LEEN_SESION } from '../visibilidad';

it.each([RolUsuario.RECEPCIONISTA, RolUsuario.SUPERADMIN, RolUsuario.PACIENTE])(
  '%s no puede releer la orientación por ID',
  async (rol) => {
    const buscarPorId = jest.fn();
    const caso = new ObtenerSesionTriajeUseCase({
      buscarPorId,
    } as unknown as TriajeRepositoryPort);
    await expect(
      caso.ejecutar('sesion-1', { usuarioId: 'u1', rol }),
    ).rejects.toThrow();
    expect(buscarPorId).not.toHaveBeenCalled();
    expect(ROLES_QUE_LEEN_SESION).not.toContain(rol);
  },
);
it('la lectura del odontólogo impone su cuenta y no acepta un identificador de colega', async () => {
  const buscarPorId = jest.fn().mockResolvedValue(null);
  const caso = new ObtenerSesionTriajeUseCase({
    buscarPorId,
  } as unknown as TriajeRepositoryPort);
  await expect(
    caso.ejecutar('sesion-ajena', {
      usuarioId: 'doctor-actual',
      rol: RolUsuario.ODONTOLOGO,
    }),
  ).rejects.toThrow();
  expect(buscarPorId).toHaveBeenCalledWith('sesion-ajena', 'doctor-actual');
  expect(ROLES_QUE_CLASIFICAN).toEqual([RolUsuario.PACIENTE]);
});
