import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { TransaccionFinanciera } from '../../domain/entities/transaccion-financiera.entity';
import { RegistroFinancieroNoPermitidoError } from '../../domain/errors/transacciones.errors';
import {
  TRANSACCION_FINANCIERA_REPOSITORY,
  TransaccionFinancieraRepositoryPort,
} from '../../domain/ports/transaccion-financiera.repository.port';
import { MontoMovimiento } from '../../domain/value-objects/monto-movimiento.vo';
import { TipoMovimientoFinanciero } from '../../domain/value-objects/tipo-movimiento.vo';
import { puedeRegistrarMovimiento } from '../visibilidad';

export interface RegistrarMovimientoComando {
  readonly pacienteId: string;
  readonly citaId: string | null;
  /** CARGO, PAGO o REEMBOLSO. AJUSTE tiene caso de uso propio. */
  readonly tipoMovimiento: TipoMovimientoFinanciero;
  /**
   * Monto como CADENA decimal con signo ('500.00', '-500.00'), no como numero.
   *
   * Misma razon que en Presupuestos: un numero JSON ya habria pasado por el
   * parser flotante antes de que ninguna validacion pudiera opinar. Aqui pesa
   * mas, porque el resultado no se puede corregir con un UPDATE.
   */
  readonly monto: string;
}

/**
 * Registro de un cobro, un pago o una devolucion.
 *
 * `registradoPor` NO ESTA EN EL COMANDO: se resuelve desde el token. Si el
 * cliente pudiera enviarlo, cualquiera con permiso de escritura podria atribuir
 * un asiento a un companero — y en un ledger inmutable esa atribucion falsa se
 * queda escrita para siempre. Es el mismo argumento que saco `creadoPor` del
 * cuerpo en Citas, con la consecuencia agravada.
 *
 * NO ADMITE AJUSTE. El tipo se valida contra TIPOS_DE_REGISTRO_DIRECTO en el
 * DTO: un AJUSTE necesita origen, comprobacion de que ese origen es del mismo
 * paciente y un rol distinto, y meterlo aqui esconderia esas tres reglas detras
 * de un `if`.
 *
 * SIN TRANSACCION EXPLICITA, a diferencia de `CrearPresupuestoUseCase`: aqui se
 * escribe UNA fila. La atomicidad de un solo INSERT la da el motor.
 */
@Injectable()
export class RegistrarMovimientoUseCase {
  constructor(
    @Inject(TRANSACCION_FINANCIERA_REPOSITORY)
    private readonly transacciones: TransaccionFinancieraRepositoryPort,
  ) {}

  async ejecutar(
    comando: RegistrarMovimientoComando,
    solicitante: Solicitante,
  ): Promise<TransaccionFinanciera> {
    // Defensa en profundidad: RolesGuard ya restringe el endpoint. Se repite
    // porque la autorizacion a nivel de recurso es logica de negocio y debe
    // sostenerse aunque manana se reetiquete el controlador (ASVS V4.1.3).
    if (!puedeRegistrarMovimiento(solicitante)) {
      throw new RegistroFinancieroNoPermitidoError();
    }

    // MontoMovimiento valida formato, techo de DECIMAL(10,2) y el rechazo del
    // cero que impone transacciones_financieras_monto_check.
    const monto = MontoMovimiento.desdeCadenaDecimal(comando.monto);

    // Las reglas se aplican ANTES del INSERT, sobre los datos sueltos: `id` y
    // `registradoEn` los genera el motor, asi que cuando existiria una entidad
    // que validar la fila ya estaria escrita. En un ledger inmutable eso no
    // tiene vuelta atras. Ver TransaccionFinanciera.exigirCoherencia.
    TransaccionFinanciera.exigirCoherencia(comando.tipoMovimiento, monto, null);

    return this.transacciones.registrar({
      pacienteId: comando.pacienteId,
      citaId: comando.citaId,
      tipoMovimiento: comando.tipoMovimiento,
      monto,
      registradoPor: solicitante.usuarioId,
      transaccionCorregidaId: null,
    });
  }
}
