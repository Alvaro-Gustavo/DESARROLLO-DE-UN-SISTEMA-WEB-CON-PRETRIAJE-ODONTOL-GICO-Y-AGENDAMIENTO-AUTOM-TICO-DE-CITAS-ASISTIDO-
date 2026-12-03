/**
 * Naturaleza de un movimiento del ledger financiero.
 *
 * Declarado en el dominio y NO importado de @prisma/client, por la misma razon
 * que EstadoCita, EstadoPieza y EstadoPresupuesto: el dominio no depende de un
 * tipo generado por el ORM. El test tipo-movimiento.spec.ts vigila que no
 * diverjan del enum `tipo_movimiento_financiero` de la base.
 */
export enum TipoMovimientoFinanciero {
  /** La clinica factura un tratamiento: el paciente pasa a deber mas. */
  CARGO = 'CARGO',
  /** El paciente abona: su deuda baja. */
  PAGO = 'PAGO',
  /** Correccion contable de un asiento anterior. Unica via de rectificacion. */
  AJUSTE = 'AJUSTE',
  /** La clinica devuelve dinero: deshace un pago recibido. */
  REEMBOLSO = 'REEMBOLSO',
}

/**
 * QUE SIGNIFICA EL SIGNO DEL MONTO, que es la convencion de la que depende todo
 * lo demas de este modulo.
 *
 * El ledger es la CUENTA CORRIENTE DEL PACIENTE. El saldo es la suma de los
 * montos, y un saldo positivo significa que el paciente debe dinero a la
 * clinica. De ahi salen las cuatro reglas:
 *
 *   CARGO      (+)  factura un tratamiento, luego aumenta la deuda.
 *   PAGO       (-)  el paciente abona, luego la reduce.
 *   REEMBOLSO  (+)  la clinica devuelve lo cobrado: deshace un PAGO, asi que
 *                   vuelve a subir lo que figura pendiente.
 *   AJUSTE   (+/-)  corrige en la direccion que haga falta. Es el unico tipo sin
 *                   signo fijo, y es justamente lo que lo hace util: si tuviera
 *                   signo obligatorio no podria rectificar en ambos sentidos, y
 *                   la unica salida seria el UPDATE que los triggers prohiben.
 *
 * POR QUE EL SIGNO SE VALIDA Y NO SE DERIVA. Seria posible guardar solo la
 * magnitud y poner el signo al leer, segun el tipo. Se descarto por dos motivos:
 * AJUSTE no tiene un signo que derivar, y la columna del DDL declara
 * `CHECK (monto <> 0)` —no `> 0`—, que es la forma que tiene el esquema de decir
 * que espera valores con signo. Derivarlo habria contradicho la tabla.
 */
export enum SignoExigido {
  POSITIVO = 'POSITIVO',
  NEGATIVO = 'NEGATIVO',
  /** Solo AJUSTE. Sigue sin admitir el cero: eso lo impone MontoMovimiento. */
  CUALQUIERA = 'CUALQUIERA',
}

const SIGNOS: Readonly<Record<TipoMovimientoFinanciero, SignoExigido>> = {
  [TipoMovimientoFinanciero.CARGO]: SignoExigido.POSITIVO,
  [TipoMovimientoFinanciero.PAGO]: SignoExigido.NEGATIVO,
  [TipoMovimientoFinanciero.REEMBOLSO]: SignoExigido.POSITIVO,
  [TipoMovimientoFinanciero.AJUSTE]: SignoExigido.CUALQUIERA,
};

export const signoExigidoPor = (
  tipo: TipoMovimientoFinanciero,
): SignoExigido => SIGNOS[tipo];

/**
 * Como se relaciona cada tipo con `transaccion_corregida_id`.
 *
 * El DDL solo obliga en un caso —`chk_ajuste_referencia_origen`: un AJUSTE sin
 * origen es un numero sin explicacion (hallazgo H-06)— y deja la columna libre
 * para el resto. El dominio afina esa libertad:
 *
 *   AJUSTE      OBLIGATORIA. Refleja el CHECK de la tabla.
 *   REEMBOLSO   OPCIONAL. Devolver dinero deshace un PAGO concreto; apuntarlo
 *               hace el rastro reconstruible, pero hay devoluciones que no
 *               corresponden a un solo cobro y forzarlo obligaria a inventar una
 *               referencia falsa.
 *   CARGO/PAGO  PROHIBIDA. Son asientos de origen: no hay nada anterior que
 *               corrijan. Es mas estricto que la tabla, y no puede rechazar nada
 *               legitimo —un cobro que apunta a otro movimiento es un AJUSTE mal
 *               etiquetado—.
 */
export enum ReferenciaAOrigen {
  OBLIGATORIA = 'OBLIGATORIA',
  OPCIONAL = 'OPCIONAL',
  PROHIBIDA = 'PROHIBIDA',
}

const REFERENCIAS: Readonly<
  Record<TipoMovimientoFinanciero, ReferenciaAOrigen>
> = {
  [TipoMovimientoFinanciero.AJUSTE]: ReferenciaAOrigen.OBLIGATORIA,
  [TipoMovimientoFinanciero.REEMBOLSO]: ReferenciaAOrigen.OPCIONAL,
  [TipoMovimientoFinanciero.CARGO]: ReferenciaAOrigen.PROHIBIDA,
  [TipoMovimientoFinanciero.PAGO]: ReferenciaAOrigen.PROHIBIDA,
};

export const referenciaExigidaPor = (
  tipo: TipoMovimientoFinanciero,
): ReferenciaAOrigen => REFERENCIAS[tipo];

/**
 * Tipos que el endpoint general de registro admite.
 *
 * AJUSTE queda fuera y tiene endpoint y caso de uso propios: exige una
 * transaccion de origen, comprueba que pertenezca al mismo paciente y esta
 * restringido a un rol distinto. Mezclarlo con los demas habria escondido esas
 * tres reglas detras de un `if` sobre el tipo.
 */
export const TIPOS_DE_REGISTRO_DIRECTO: readonly TipoMovimientoFinanciero[] = [
  TipoMovimientoFinanciero.CARGO,
  TipoMovimientoFinanciero.PAGO,
  TipoMovimientoFinanciero.REEMBOLSO,
];
