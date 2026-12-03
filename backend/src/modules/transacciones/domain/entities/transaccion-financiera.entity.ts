import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import {
  AjusteSinOrigenError,
  ReferenciaAOrigenNoAdmitidaError,
  SignoDeMovimientoInvalidoError,
} from '../errors/transacciones.errors';
import { MontoMovimiento } from '../value-objects/monto-movimiento.vo';
import {
  ReferenciaAOrigen,
  referenciaExigidaPor,
  SignoExigido,
  signoExigidoPor,
  TipoMovimientoFinanciero,
} from '../value-objects/tipo-movimiento.vo';

export interface TransaccionFinancieraProps {
  readonly id: string;
  readonly pacienteId: string;
  /**
   * Cita que origino el movimiento, si la hubo.
   *
   * Nullable en la tabla y nullable aqui: hay movimientos que no nacen de una
   * cita —un abono a cuenta, la devolucion de un deposito— y forzar una cita
   * ficticia para encajarlos falsearia el dato clinico.
   */
  readonly citaId: string | null;
  readonly tipoMovimiento: TipoMovimientoFinanciero;
  readonly monto: MontoMovimiento;
  /** `usuarios.id`, no `doctores.id`: quien teclea el asiento, sea quien sea. */
  readonly registradoPor: string;
  readonly registradoEn: Date;
  readonly transaccionCorregidaId: string | null;
}

export interface DatosNuevaTransaccion {
  readonly pacienteId: string;
  readonly citaId: string | null;
  readonly tipoMovimiento: TipoMovimientoFinanciero;
  readonly monto: MontoMovimiento;
  readonly registradoPor: string;
  readonly transaccionCorregidaId: string | null;
}

/**
 * Un asiento del ledger financiero.
 *
 * NO TIENE UN SOLO METODO QUE CAMBIE SU ESTADO, y la ausencia es el diseno
 * entero, no un descuido. La tabla lleva dos triggers que rechazan UPDATE,
 * DELETE y TRUNCATE con SQLSTATE 23001; una entidad con setters prometeria algo
 * que el motor va a denegar. La correccion de un asiento es OTRO asiento, de
 * tipo AJUSTE, que referencia al primero.
 *
 * Comparelo con `Presupuesto`, que si tiene `cambiarEstado`: un presupuesto es
 * un documento vivo que pasa de borrador a enviado a aceptado. Un asiento
 * contable es un hecho ocurrido, y los hechos no cambian de opinion.
 *
 * TypeScript puro: sin decoradores de Nest, sin tipos de Prisma, sin HTTP.
 */
export class TransaccionFinanciera {
  private static readonly PATRON_UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

  readonly id: string;
  readonly pacienteId: string;
  readonly citaId: string | null;
  readonly tipoMovimiento: TipoMovimientoFinanciero;
  readonly monto: MontoMovimiento;
  readonly registradoPor: string;
  readonly registradoEn: Date;
  readonly transaccionCorregidaId: string | null;

  private constructor(props: TransaccionFinancieraProps) {
    this.id = props.id;
    this.pacienteId = props.pacienteId;
    this.citaId = props.citaId;
    this.tipoMovimiento = props.tipoMovimiento;
    this.monto = props.monto;
    this.registradoPor = props.registradoPor;
    this.registradoEn = props.registradoEn;
    this.transaccionCorregidaId = props.transaccionCorregidaId;
  }

  static crear(props: TransaccionFinancieraProps): TransaccionFinanciera {
    TransaccionFinanciera.exigirCoherencia(
      props.tipoMovimiento,
      props.monto,
      props.transaccionCorregidaId,
    );

    return new TransaccionFinanciera(props);
  }

  /** Mapea una fila existente. NO valida. Solo la usa el adaptador. */
  static reconstituir(
    props: TransaccionFinancieraProps,
  ): TransaccionFinanciera {
    return new TransaccionFinanciera(props);
  }

  /**
   * Valida las reglas del asiento SIN necesitar la entidad construida.
   *
   * POR QUE ES ESTATICA Y SE INVOCA ANTES DE ESCRIBIR. Es la leccion que dejo
   * Fichas Clinicas: `id` y `registradoEn` los genera el motor, asi que cuando
   * existe una instancia la fila YA esta escrita. Si la regla solo viviera en
   * `crear`, el repositorio —que hace `prisma.create` y luego `reconstituir`—
   * nunca la aplicaria.
   *
   * En este modulo el matiz pesa mas que en ningun otro: una fila mal validada
   * en un ledger inmutable no se puede corregir borrandola.
   */
  static exigirCoherencia(
    tipo: TipoMovimientoFinanciero,
    monto: MontoMovimiento,
    transaccionCorregidaId: string | null,
  ): void {
    const signo = signoExigidoPor(tipo);

    if (signo === SignoExigido.POSITIVO && !monto.esPositivo()) {
      throw new SignoDeMovimientoInvalidoError(tipo, signo);
    }
    if (signo === SignoExigido.NEGATIVO && !monto.esNegativo()) {
      throw new SignoDeMovimientoInvalidoError(tipo, signo);
    }

    const referencia = referenciaExigidaPor(tipo);

    if (
      referencia === ReferenciaAOrigen.OBLIGATORIA &&
      transaccionCorregidaId === null
    ) {
      throw new AjusteSinOrigenError();
    }
    if (
      referencia === ReferenciaAOrigen.PROHIBIDA &&
      transaccionCorregidaId !== null
    ) {
      throw new ReferenciaAOrigenNoAdmitidaError(tipo);
    }

    if (
      transaccionCorregidaId !== null &&
      !TransaccionFinanciera.PATRON_UUID.test(transaccionCorregidaId)
    ) {
      throw new ValorInvalidoError(
        'La transaccion corregida no es un UUID valido',
      );
    }
  }

  /** ¿Es una rectificacion de otro asiento? */
  esCorrectivo(): boolean {
    return this.transaccionCorregidaId !== null;
  }
}
