import { PaginaDe } from '../../../shared/domain/pagina';
import { TransaccionFinanciera } from '../domain/entities/transaccion-financiera.entity';
import { TipoMovimientoFinanciero } from '../domain/value-objects/tipo-movimiento.vo';

/**
 * Forma con la que un asiento del ledger sale por HTTP.
 *
 * Existe para que la entidad de dominio NO se serialice directamente. Si se
 * devolviera tal cual, `MontoMovimiento` saldria como `{ centavos: ... }` —un
 * BigInt, que ademas `JSON.stringify` no sabe serializar y hace fallar la
 * respuesta con un TypeError— y cada campo nuevo apareceria sin que nadie lo
 * decidiera.
 */

export interface TransaccionRespuesta {
  readonly id: string;
  readonly pacienteId: string;
  readonly citaId: string | null;
  readonly tipoMovimiento: TipoMovimientoFinanciero;
  /**
   * Monto CON SIGNO, como cadena decimal: '500.00', '-500.00'.
   *
   * No se devuelve como numero JSON a proposito. Un `number` en JSON es un
   * flotante IEEE 754, y el cliente que lo lea recibe el mismo problema de
   * redondeo que el servidor se ha tomado la molestia de evitar internamente.
   *
   * El signo es informacion, no adorno: positivo aumenta lo que el paciente
   * debe, negativo lo reduce. Ver tipo-movimiento.vo.ts.
   */
  readonly monto: string;
  /**
   * El importe sin signo, para pintarlo junto a la etiqueta del tipo.
   *
   * Se incluye ademas del monto con signo para que la interfaz no tenga que
   * quitar el guion por su cuenta —que es donde acaba apareciendo un `parseFloat`
   * y con el, otra vez, el flotante—.
   */
  readonly importe: string;
  readonly registradoPor: string;
  readonly registradoEn: string;
  /** El asiento que este corrige, si es correctivo. */
  readonly transaccionCorregidaId: string | null;
  readonly esCorrectivo: boolean;
}

export interface PaginaRespuesta<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly pagina: number;
  readonly tamanoPagina: number;
  /** Calculado aqui para que el cliente no tenga que replicar la division. */
  readonly totalPaginas: number;
}

export const aTransaccionRespuesta = (
  transaccion: TransaccionFinanciera,
): TransaccionRespuesta => ({
  id: transaccion.id,
  pacienteId: transaccion.pacienteId,
  citaId: transaccion.citaId,
  tipoMovimiento: transaccion.tipoMovimiento,
  monto: transaccion.monto.aCadenaDecimal(),
  importe: transaccion.monto.magnitud().aCadenaDecimal(),
  registradoPor: transaccion.registradoPor,
  registradoEn: transaccion.registradoEn.toISOString(),
  transaccionCorregidaId: transaccion.transaccionCorregidaId,
  esCorrectivo: transaccion.esCorrectivo(),
});

export const aPaginaRespuesta = (
  pagina: PaginaDe<TransaccionFinanciera>,
): PaginaRespuesta<TransaccionRespuesta> => ({
  items: pagina.items.map(aTransaccionRespuesta),
  total: pagina.total,
  pagina: pagina.pagina,
  tamanoPagina: pagina.tamanoPagina,
  totalPaginas: Math.ceil(pagina.total / pagina.tamanoPagina),
});

/*
 * NO SE DEVUELVE EL SALDO, ni en el asiento ni en la pagina.
 *
 * Un extracto paginado con un saldo al pie invita a leerlo como el saldo del
 * paciente, y seria la suma de VEINTE movimientos, no la de su cuenta. El saldo
 * real exige agregar sobre toda la tabla —un `SUM(monto) WHERE paciente_id`— y
 * eso es un endpoint propio con su propia decision de a quien se le muestra.
 *
 * Queda pendiente. La convencion de signos que lo haria posible ya esta fijada y
 * se aplica en cada escritura; lo que falta es la consulta y decidir si el saldo
 * de un paciente puede consultarlo cualquiera con acceso financiero.
 */
