import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { Recepcionista } from '../../domain/entities/recepcionista.entity';
import { RecepcionistaNoEncontradoError } from '../../domain/errors/recepcionistas.errors';
import {
  RECEPCIONISTA_REPOSITORY,
  RecepcionistaRepositoryPort,
} from '../../domain/ports/recepcionista.repository.port';
import { puedeVerRecepcionistas } from '../visibilidad';

/**
 * Consulta de un perfil de recepcionista concreto.
 *
 * Aqui vive la autorizacion a nivel de RECURSO, que ningun guard puede cubrir:
 * RolesGuard sabe que rol puede entrar al endpoint, pero no si el perfil pedido
 * es el suyo. Para saberlo hay que cargarlo primero (ASVS V4.1.3).
 */
@Injectable()
export class ObtenerRecepcionistaUseCase {
  constructor(
    @Inject(RECEPCIONISTA_REPOSITORY)
    private readonly recepcionistas: RecepcionistaRepositoryPort,
  ) {}

  async ejecutar(id: string, solicitante: Solicitante): Promise<Recepcionista> {
    const recepcionista = await this.recepcionistas.buscarPorId(id);

    if (recepcionista === null) {
      throw new RecepcionistaNoEncontradoError();
    }

    // 404 y NO 403 cuando el perfil existe pero el solicitante no puede verlo.
    // Un 403 confirmaria que ese id corresponde a un recepcionista real, que es
    // la informacion que busca quien enumera identificadores ajenos (IDOR,
    // ASVS V4.1.1). Desde fuera, "no existe" y "no puedes verlo" deben ser
    // indistinguibles.
    //
    // Un ODONTOLOGO cae aqui: ver `visibilidad.ts` para por que no se usa
    // esPersonal().
    if (
      !puedeVerRecepcionistas(solicitante) &&
      !recepcionista.perteneceA(solicitante.usuarioId)
    ) {
      throw new RecepcionistaNoEncontradoError();
    }

    return recepcionista;
  }
}
