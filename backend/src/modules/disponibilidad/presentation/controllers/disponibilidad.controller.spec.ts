import { ForbiddenException } from '@nestjs/common';
import { DisponibilidadController } from './disponibilidad.controller';
import { ConsultarDisponibilidadUseCase } from '../../application/use-cases/consultar-disponibilidad.use-case';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';

const query = {
  doctorId: 'doctor-1',
  desde: '2030-01-10',
  hasta: '2030-01-10',
  modalidad: 'PRESENCIAL' as const,
};
const actor = (rol: RolUsuario) =>
  ({ id: 'actor-1', rol }) as UsuarioAutenticado;
function entorno() {
  const ejecutar = jest
    .fn()
    .mockResolvedValue({
      doctorId: 'doctor-1',
      duracionEfectivaMinutos: 30,
      dias: [],
    });
  return {
    ejecutar,
    controller: new DisponibilidadController({
      ejecutar,
    } as unknown as ConsultarDisponibilidadUseCase),
  };
}
it('un paciente no puede pedir la excepción de mostrador', async () => {
  const e = entorno();
  await expect(
    e.controller.consultar(query, actor(RolUsuario.PACIENTE)),
  ).rejects.toBeInstanceOf(ForbiddenException);
  expect(e.ejecutar).not.toHaveBeenCalled();
});
it('recepción puede ver los horarios cercanos cuando ya verificó el pago', async () => {
  const e = entorno();
  await e.controller.consultar(query, actor(RolUsuario.RECEPCIONISTA));
  expect(e.ejecutar).toHaveBeenCalledWith(
    expect.objectContaining({ pagoEnRecepcion: true }),
  );
});
it('una consulta normal conserva la espera aunque provenga de recepción', async () => {
  const e = entorno();
  await e.controller.consultar(
    { ...query, modalidad: undefined },
    actor(RolUsuario.RECEPCIONISTA),
  );
  expect(e.ejecutar).toHaveBeenCalledWith(
    expect.objectContaining({ pagoEnRecepcion: false }),
  );
});
