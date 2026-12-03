import { Inject, Injectable } from '@nestjs/common';

import {
  NOTIFICADOR_PORT,
  NotificadorPort,
  TipoDeAviso,
} from '../../../../shared/domain/ports/notificador.port';
import {
  PERFIL_PACIENTE_REPOSITORY,
  PerfilPacientePort,
} from '../../../../shared/domain/ports/perfil-paciente.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import {
  CitaNoEncontradaError,
  ConfirmacionDeReservaFueraDeEstadoError,
} from '../../domain/errors/citas.errors';
import {
  CITA_REPOSITORY,
  CitaRepositoryPort,
} from '../../domain/ports/cita.repository.port';
import { EstadoCita } from '../../domain/value-objects/estado-cita.vo';

/**
 * El paciente avisa «ya pague el adelanto» de una reserva suya (RN-05/RN-06).
 *
 * NO CONFIRMA NADA. La reserva sigue RESERVADA: quien da el pago por bueno es
 * recepcion, despues de verlo en la cuenta (`PATCH /citas/:id/confirmacion-de-pago`).
 * Esto solo pone la reserva delante de recepcion en su campanita, para que no
 * dependa de que alguien revise la lista de cobros pendientes a tiempo.
 *
 * Una cita AJENA o inexistente da 404, igual que en el resto del portal: no se
 * confirma que exista una cita de otro paciente con ese id.
 */
@Injectable()
export class DeclararPagoDeReservaUseCase {
  constructor(
    @Inject(CITA_REPOSITORY)
    private readonly citas: CitaRepositoryPort,
    @Inject(PERFIL_PACIENTE_REPOSITORY)
    private readonly perfilesDePaciente: PerfilPacientePort,
    @Inject(NOTIFICADOR_PORT)
    private readonly notificador: NotificadorPort,
  ) {}

  async ejecutar(citaId: string, solicitante: Solicitante): Promise<void> {
    if (solicitante.rol !== RolUsuario.PACIENTE) {
      throw new CitaNoEncontradaError();
    }

    const [cita, pacienteId] = await Promise.all([
      this.citas.buscarPorId(citaId),
      this.perfilesDePaciente.resolverPacienteIdPorUsuario(solicitante.usuarioId),
    ]);

    if (cita === null || pacienteId === null || cita.pacienteId !== pacienteId) {
      throw new CitaNoEncontradaError();
    }

    // Ya confirmada, expirada o cancelada: no hay pago pendiente que avisar.
    if (cita.estado !== EstadoCita.RESERVADA) {
      throw new ConfirmacionDeReservaFueraDeEstadoError(cita.estado);
    }

    await this.notificador.encolar({
      tipo: TipoDeAviso.PAGO_DECLARADO,
      citaId: cita.id,
      actorRol: solicitante.rol,
    });
  }
}
