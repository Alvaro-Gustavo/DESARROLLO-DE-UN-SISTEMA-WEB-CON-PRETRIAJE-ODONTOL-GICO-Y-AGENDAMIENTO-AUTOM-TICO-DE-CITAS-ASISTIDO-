import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { Dinero } from '../../../../shared/domain/value-objects/dinero.vo';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { TransaccionFinanciera } from '../../domain/entities/transaccion-financiera.entity';
import {
  EstadoDeCuentaNoPermitidoError,
  ReferenciaDeTransaccionNoEncontradaError,
} from '../../domain/errors/transacciones.errors';
import {
  DatosDeEstadoDeCuenta,
  ESTADO_DE_CUENTA_PORT,
  EstadoDeCuentaPort,
  MovimientoDeCuenta,
} from '../../domain/ports/estado-de-cuenta.port';
import {
  TRANSACCION_FINANCIERA_REPOSITORY,
  TransaccionFinancieraRepositoryPort,
} from '../../domain/ports/transaccion-financiera.repository.port';
import { MontoMovimiento } from '../../domain/value-objects/monto-movimiento.vo';
import { TipoMovimientoFinanciero } from '../../domain/value-objects/tipo-movimiento.vo';

/** Cuantos movimientos se listan. Los totales se calculan sobre todos. */
export const MOVIMIENTOS_LISTADOS = 100;

export interface EstadoDeCuenta {
  readonly paciente: DatosDeEstadoDeCuenta['paciente'];
  /** Lo facturado por tratamientos: la suma de los CARGO. */
  readonly costoTotalCentavos: bigint;
  /** Lo abonado: la suma de los PAGO, en positivo. */
  readonly abonadoCentavos: bigint;
  /** Devoluciones (aumentan lo que el paciente debe, porque se le devolvio). */
  readonly reembolsadoCentavos: bigint;
  /** Correcciones de administracion, con su signo. */
  readonly ajustesCentavos: bigint;
  /** Suma de TODO el ledger. Positivo: lo que debe. Negativo: saldo a favor. */
  readonly saldoCentavos: bigint;
  readonly movimientos: readonly MovimientoDeCuenta[];
  readonly totalMovimientos: number;
}

export interface RegistrarAbonoComando {
  readonly pacienteId: string;
  readonly citaId: string | null;
  /** Importe POSITIVO ("150.00"); se asienta como PAGO negativo. */
  readonly monto: string;
}

/**
 * Estado de cuenta y plan de pagos: lo que la recepcionista necesita para
 * cobrar, y nada mas.
 *
 * SOLO RECEPCIONISTA, en el caso de uso ademas de en el controlador. Es mas
 * estrecho que el resto del ledger (que admite SUPERADMIN) porque asi lo fija el
 * requisito: el cobro en mostrador es de recepcion.
 *
 * NO TOCA NADA CLINICO, POR CONSTRUCCION Y NO POR DISCIPLINA: sus dos
 * dependencias son el puerto de lectura del estado de cuenta —cuya forma no
 * tiene campos clinicos— y el repositorio del ledger. Ningun puerto de fichas,
 * odontograma o historial esta inyectado aqui; no hay forma de leerlos ni de
 * escribirlos desde este caso de uso.
 *
 * UN ABONO ES UN `PAGO` DEL LEDGER, no una tabla nueva: hereda su inmutabilidad
 * (trigger append-only), su FK a paciente y cita y su regla de signo. Un plan de
 * pagos son varios abonos parciales contra la misma deuda.
 */
@Injectable()
export class EstadoDeCuentaUseCases {
  constructor(
    @Inject(ESTADO_DE_CUENTA_PORT)
    private readonly estados: EstadoDeCuentaPort,
    @Inject(TRANSACCION_FINANCIERA_REPOSITORY)
    private readonly ledger: TransaccionFinancieraRepositoryPort,
  ) {}

  async obtener(
    pacienteId: string,
    solicitante: Solicitante,
  ): Promise<EstadoDeCuenta> {
    this.exigirRecepcion(solicitante);

    const datos = await this.estados.leer(pacienteId, MOVIMIENTOS_LISTADOS);

    if (datos === null) {
      throw new ReferenciaDeTransaccionNoEncontradaError();
    }

    const sumas = datos.sumasPorTipo;
    const saldo = Object.values(sumas).reduce((a, b) => a + b, 0n);

    return {
      paciente: datos.paciente,
      costoTotalCentavos: sumas[TipoMovimientoFinanciero.CARGO],
      abonadoCentavos: -sumas[TipoMovimientoFinanciero.PAGO],
      reembolsadoCentavos: sumas[TipoMovimientoFinanciero.REEMBOLSO],
      ajustesCentavos: sumas[TipoMovimientoFinanciero.AJUSTE],
      saldoCentavos: saldo,
      movimientos: datos.movimientos,
      totalMovimientos: datos.totalMovimientos,
    };
  }

  async registrarAbono(
    comando: RegistrarAbonoComando,
    solicitante: Solicitante,
  ): Promise<TransaccionFinanciera> {
    this.exigirRecepcion(solicitante);

    // Positivo, dos decimales, techo de la columna y distinto de cero: Dinero
    // valida lo primero y MontoMovimiento el cero.
    const importe = Dinero.desdeCadenaDecimal(comando.monto);
    const monto = MontoMovimiento.desdeCentavos(-importe.centavos);

    if (
      !(await this.estados.referenciasValidas(
        comando.pacienteId,
        comando.citaId,
      ))
    ) {
      // Mismo 404 para «no existe» y «la cita es de otro»: no se confirma a
      // quien pertenece una cita que no es del paciente indicado.
      throw new ReferenciaDeTransaccionNoEncontradaError();
    }

    TransaccionFinanciera.exigirCoherencia(
      TipoMovimientoFinanciero.PAGO,
      monto,
      null,
    );

    return this.ledger.registrar({
      pacienteId: comando.pacienteId,
      citaId: comando.citaId,
      tipoMovimiento: TipoMovimientoFinanciero.PAGO,
      monto,
      registradoPor: solicitante.usuarioId,
      transaccionCorregidaId: null,
    });
  }

  private exigirRecepcion(solicitante: Solicitante): void {
    if (solicitante.rol !== RolUsuario.RECEPCIONISTA) {
      throw new EstadoDeCuentaNoPermitidoError();
    }
  }
}
