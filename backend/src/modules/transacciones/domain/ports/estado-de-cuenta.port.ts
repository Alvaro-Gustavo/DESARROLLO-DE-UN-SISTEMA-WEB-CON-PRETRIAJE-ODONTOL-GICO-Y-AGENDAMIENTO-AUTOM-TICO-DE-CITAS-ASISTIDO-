import { TipoMovimientoFinanciero } from '../value-objects/tipo-movimiento.vo';

export const ESTADO_DE_CUENTA_PORT = Symbol('ESTADO_DE_CUENTA_PORT');

/**
 * Lectura del estado de cuenta de un paciente.
 *
 * UN PUERTO PROPIO, DE SOLO LECTURA, Y CON UNA FORMA CERRADA. Lo que sale de aqui
 * es todo lo que la pantalla de cobro puede llegar a ver, y por eso los tipos no
 * dejan sitio a nada clinico: del paciente, su identificador y su nombre; de la
 * cita, su fecha y el NOMBRE del tratamiento —el concepto que se cobra—. Ni
 * diagnostico, ni notas, ni odontograma: la consulta que implementa este puerto
 * no toca `fichas_clinicas` ni `odontograma_piezas`, y no tendria donde ponerlos.
 */

export interface MovimientoDeCuenta {
  readonly id: string;
  readonly tipoMovimiento: TipoMovimientoFinanciero;
  /** Centavos con signo: positivo aumenta la deuda, negativo la reduce. */
  readonly montoCentavos: bigint;
  readonly registradoEn: Date;
  readonly cita: {
    readonly id: string;
    readonly fechaHoraInicio: Date;
    /** El concepto que se cobra. Es dato del catalogo, no de la ficha. */
    readonly tratamiento: string;
  } | null;
}

export interface DatosDeEstadoDeCuenta {
  readonly paciente: { readonly id: string; readonly nombreCompleto: string };
  /** Sumas por tipo sobre TODO el ledger del paciente, calculadas en la base. */
  readonly sumasPorTipo: Readonly<Record<TipoMovimientoFinanciero, bigint>>;
  /** Los ultimos movimientos, del mas reciente al mas antiguo. */
  readonly movimientos: readonly MovimientoDeCuenta[];
  /** Cuantos movimientos tiene la cuenta en total (puede ser mas que los listados). */
  readonly totalMovimientos: number;
}

export interface EstadoDeCuentaPort {
  /** `null` si el paciente no existe. */
  leer(
    pacienteId: string,
    limiteMovimientos: number,
  ): Promise<DatosDeEstadoDeCuenta | null>;

  /** ¿Existe el paciente y, si se indica cita, es SUYA? */
  referenciasValidas(
    pacienteId: string,
    citaId: string | null,
  ): Promise<boolean>;
}
