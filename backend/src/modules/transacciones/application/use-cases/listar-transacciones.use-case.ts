import { Inject, Injectable } from '@nestjs/common';

import {
  PaginaDe,
  TAMANO_PAGINA_MAXIMO,
  TAMANO_PAGINA_POR_DEFECTO,
} from '../../../../shared/domain/pagina';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { TransaccionFinanciera } from '../../domain/entities/transaccion-financiera.entity';
import { ConsultaFinancieraNoPermitidaError } from '../../domain/errors/transacciones.errors';
import {
  TRANSACCION_FINANCIERA_REPOSITORY,
  TransaccionFinancieraRepositoryPort,
} from '../../domain/ports/transaccion-financiera.repository.port';
import { TipoMovimientoFinanciero } from '../../domain/value-objects/tipo-movimiento.vo';
import { tieneAccesoFinanciero } from '../visibilidad';

export interface ListarTransaccionesComando {
  readonly pacienteId?: string;
  readonly citaId?: string;
  readonly tipoMovimiento?: TipoMovimientoFinanciero;
  readonly pagina?: number;
  readonly tamanoPagina?: number;
}

/**
 * Extracto paginado y cronologico del ledger.
 *
 * EL ORDEN NO ES CONFIGURABLE, y se decide en el puerto, no aqui: un ledger se
 * lee en el orden en que ocurrieron los hechos. Permitir ordenar por importe
 * convertiria el extracto en un informe cualquiera y facilitaria justo la
 * consulta que no interesa ofrecer —"los movimientos mas grandes de la
 * clinica"— a quien solo deberia estar revisando la caja del dia.
 */
@Injectable()
export class ListarTransaccionesUseCase {
  constructor(
    @Inject(TRANSACCION_FINANCIERA_REPOSITORY)
    private readonly transacciones: TransaccionFinancieraRepositoryPort,
  ) {}

  async ejecutar(
    comando: ListarTransaccionesComando,
    solicitante: Solicitante,
  ): Promise<PaginaDe<TransaccionFinanciera>> {
    if (!tieneAccesoFinanciero(solicitante)) {
      throw new ConsultaFinancieraNoPermitidaError();
    }

    // El techo se vuelve a aplicar aqui aunque el DTO ya lo valide: este caso de
    // uso tambien puede invocarse desde codigo que no pasa por un DTO, y sin
    // techo `?tamanoPagina=1000000` materializa la tabla entera en memoria
    // (ASVS V13.2.2).
    const tamanoPagina = Math.min(
      comando.tamanoPagina ?? TAMANO_PAGINA_POR_DEFECTO,
      TAMANO_PAGINA_MAXIMO,
    );

    return this.transacciones.listar({
      pacienteId: comando.pacienteId,
      citaId: comando.citaId,
      tipoMovimiento: comando.tipoMovimiento,
      pagina: comando.pagina ?? 1,
      tamanoPagina,
    });
  }
}
