import { Inject, Injectable } from '@nestjs/common';
import {
  PERFIL_PACIENTE_REPOSITORY,
  PerfilPacientePort,
} from '../../../shared/domain/ports/perfil-paciente.port';
import { Solicitante } from '../../../shared/domain/solicitante';
import { RolUsuario } from '../../auth/domain/entities/usuario.entity';
import { Cita } from '../domain/entities/cita.entity';
import {
  FICHA_CONFIRMACION_PORT,
  FichaConfirmacion,
  FichaConfirmacionPort,
} from '../domain/ports/ficha-confirmacion.port';

/** Ficha del titular o del personal de recepción autorizado; excluye odontólogos. */
@Injectable()
export class FichasConfirmadasDeCitas {
  constructor(
    @Inject(FICHA_CONFIRMACION_PORT)
    private readonly fichas: FichaConfirmacionPort,
    @Inject(PERFIL_PACIENTE_REPOSITORY)
    private readonly pacientes: PerfilPacientePort,
  ) {}

  async para(
    citas: readonly Cita[],
    solicitante: Solicitante,
  ): Promise<ReadonlyMap<string, FichaConfirmacion>> {
    if (
      solicitante.rol === RolUsuario.RECEPCIONISTA ||
      solicitante.rol === RolUsuario.SUPERADMIN
    ) {
      return citas.length
        ? this.fichas.consultarPropias(citas.map((c) => c.id))
        : new Map();
    }
    if (solicitante.rol !== RolUsuario.PACIENTE || citas.length === 0)
      return new Map();
    const pacienteId = await this.pacientes.resolverPacienteIdPorUsuario(
      solicitante.usuarioId,
    );
    if (!pacienteId) return new Map();
    const ids = citas
      .filter((cita) => cita.pacienteId === pacienteId)
      .map((cita) => cita.id);
    return ids.length
      ? this.fichas.consultarPropias(ids, pacienteId)
      : new Map();
  }
}
