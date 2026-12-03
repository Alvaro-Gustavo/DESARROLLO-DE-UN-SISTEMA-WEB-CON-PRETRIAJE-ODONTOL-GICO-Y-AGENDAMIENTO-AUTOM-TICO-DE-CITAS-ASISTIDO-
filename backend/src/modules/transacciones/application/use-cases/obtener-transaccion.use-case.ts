import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { TransaccionFinanciera } from '../../domain/entities/transaccion-financiera.entity';
import {
  ConsultaFinancieraNoPermitidaError,
  TransaccionNoEncontradaError,
} from '../../domain/errors/transacciones.errors';
import {
  TRANSACCION_FINANCIERA_REPOSITORY,
  TransaccionFinancieraRepositoryPort,
} from '../../domain/ports/transaccion-financiera.repository.port';
import { tieneAccesoFinanciero } from '../visibilidad';

/**
 * Consulta de un asiento concreto.
 *
 * El orden de las dos comprobaciones importa: PRIMERO el rol, DESPUES la
 * existencia. Al reves, un ODONTOLOGO podria distinguir un id que existe de uno
 * que no por el error que recibe, y eso convierte el endpoint en un oraculo de
 * identificadores aunque nunca llegue a ver el contenido.
 */
@Injectable()
export class ObtenerTransaccionUseCase {
  constructor(
    @Inject(TRANSACCION_FINANCIERA_REPOSITORY)
    private readonly transacciones: TransaccionFinancieraRepositoryPort,
  ) {}

  async ejecutar(
    id: string,
    solicitante: Solicitante,
  ): Promise<TransaccionFinanciera> {
    if (!tieneAccesoFinanciero(solicitante)) {
      throw new ConsultaFinancieraNoPermitidaError();
    }

    const transaccion = await this.transacciones.buscarPorId(id);

    if (transaccion === null) {
      throw new TransaccionNoEncontradaError();
    }

    return transaccion;
  }
}
