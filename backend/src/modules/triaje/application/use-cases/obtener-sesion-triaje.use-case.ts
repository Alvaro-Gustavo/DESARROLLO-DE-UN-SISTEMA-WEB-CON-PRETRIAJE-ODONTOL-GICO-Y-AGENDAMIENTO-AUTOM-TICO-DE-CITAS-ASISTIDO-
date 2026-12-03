import { Inject, Injectable } from '@nestjs/common';

import type { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { SesionDeTriajeNoEncontradaError } from '../../domain/errors/triaje.errors';
import {
  TRIAJE_REPOSITORY,
  type SesionTriaje,
  type TriajeRepositoryPort,
} from '../../domain/ports/triaje.repository.port';

/** Lectura administrativa o clinica, acotada a la cita del odontologo. */
@Injectable()
export class ObtenerSesionTriajeUseCase {
  constructor(
    @Inject(TRIAJE_REPOSITORY) private readonly triajes: TriajeRepositoryPort,
  ) {}

  async ejecutar(id: string, solicitante: Solicitante): Promise<SesionTriaje> {
    if (solicitante.rol !== RolUsuario.ODONTOLOGO) {
      throw new SesionDeTriajeNoEncontradaError();
    }

    const sesion = await this.triajes.buscarPorId(id, solicitante.usuarioId);

    if (sesion === null) {
      throw new SesionDeTriajeNoEncontradaError();
    }

    return sesion;
  }
}
