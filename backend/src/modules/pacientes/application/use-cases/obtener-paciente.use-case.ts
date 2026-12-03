import { Inject, Injectable } from '@nestjs/common';

import { Solicitante, esPersonal } from '../../../../shared/domain/solicitante';
import { Paciente } from '../../domain/entities/paciente.entity';
import { PacienteNoEncontradoError } from '../../domain/errors/pacientes.errors';
import {
  PACIENTE_REPOSITORY,
  PacienteRepositoryPort,
} from '../../domain/ports/paciente.repository.port';

/**
 * Consulta de una ficha concreta.
 *
 * Aqui vive la autorizacion a nivel de RECURSO, que ningun guard puede cubrir:
 * RolesGuard sabe que un PACIENTE puede entrar al endpoint, pero no si la ficha
 * que pide es la suya. Para saberlo hay que cargarla primero.
 */
@Injectable()
export class ObtenerPacienteUseCase {
  constructor(
    @Inject(PACIENTE_REPOSITORY)
    private readonly pacientes: PacienteRepositoryPort,
  ) {}

  async ejecutar(id: string, solicitante: Solicitante): Promise<Paciente> {
    const paciente = await this.pacientes.buscarPorId(id);

    if (paciente === null) {
      throw new PacienteNoEncontradoError();
    }

    // Un paciente solo ve su propia ficha. Se responde 404 y NO 403 cuando la
    // ficha existe pero es de otro: un 403 confirmaria que ese id corresponde a
    // un paciente real, que es exactamente la informacion que busca quien
    // enumera identificadores ajenos (IDOR, ASVS V4.1.1). Desde fuera, "no
    // existe" y "no es tuya" deben ser indistinguibles.
    if (!esPersonal(solicitante) && paciente.usuarioId !== solicitante.usuarioId) {
      throw new PacienteNoEncontradoError();
    }

    return paciente;
  }
}
