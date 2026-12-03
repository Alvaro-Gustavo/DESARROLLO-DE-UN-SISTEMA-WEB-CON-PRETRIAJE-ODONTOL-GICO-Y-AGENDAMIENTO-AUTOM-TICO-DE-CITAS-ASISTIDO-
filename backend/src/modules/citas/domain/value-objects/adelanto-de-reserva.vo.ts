import { Dinero } from '../../../../shared/domain/value-objects/dinero.vo';

/**
 * El adelanto que convierte una reserva en cita firme (RN-06).
 *
 * EL MONTO LO CALCULA EL SERVIDOR, NUNCA LLEGA EN LA PETICION, y esa es la
 * decision de seguridad de esta clase. El endpoint de confirmacion dice «el pago
 * por QR esta verificado»; cuanto son el 30% lo deduce el sistema del precio del
 * tratamiento. Si el importe viajara en el cuerpo, recepcion —o cualquiera con
 * su sesion— podria confirmar una cita de 1.500 Bs declarando un adelanto de
 * 1 Bs, y el ledger lo registraria como correcto para siempre, porque es
 * inmutable. Es la misma doctrina que saco `creadoPor` del cuerpo en Citas y
 * `registradoPor` en Transacciones: lo que el servidor puede deducir, el cliente
 * no lo declara.
 *
 * Esto hace la manipulacion INEXPRESABLE en vez de prohibida, que es el criterio
 * que el proyecto aplica desde `notificaciones` sin columna de cuerpo (RN-16):
 * no hay validacion que puentear porque no hay campo que enviar.
 *
 * EL SIGNO ES NEGATIVO AL LLEGAR AL LEDGER. La convencion del libro financiero
 * —documentada en `tipo-movimiento.vo.ts`— es que el saldo positivo es deuda del
 * paciente, asi que un PAGO la reduce. El 30% se guarda como '-45.00', no
 * '45.00'. Esta clase conoce esa convencion porque es quien produce el asiento;
 * el resto del modulo de Citas no tiene que saberla.
 */
export class AdelantoDeReserva {
  /**
   * RN-06: el 30%.
   *
   * ENTERO Y NO 0.3, a proposito. `Dinero.porcentajeAlAlza` solo acepta enteros
   * precisamente para que un porcentaje no pueda entrar como flotante: 0.3 no es
   * representable en binario, y aunque aqui la multiplicacion sea por centavos
   * enteros, admitirlo abriria la puerta a que el siguiente porcentaje del
   * sistema —un recargo, un descuento— si se calculara con un `double`.
   */
  static readonly PORCENTAJE = 30;

  private constructor(
    /** El importe exigido, en positivo. Es lo que se le dice al paciente. */
    readonly importe: Dinero,
    /** El precio del que sale, conservado para poder justificar el calculo. */
    readonly precioBase: Dinero,
  ) {}

  /**
   * Calcula el adelanto a partir del precio base del tratamiento.
   *
   * No rechaza el precio cero: un tratamiento gratuito —una primera consulta de
   * valoracion, por ejemplo— produce un adelanto de 0.00, y eso es coherente.
   * Lo que hace el caso de uso con un adelanto de cero es decision suya, y esta
   * documentada alli: el ledger no admite asientos de importe cero
   * (`transacciones_financieras_monto_check`), asi que no se escribe ninguno.
   */
  static desdePrecioBase(precioBase: Dinero): AdelantoDeReserva {
    return new AdelantoDeReserva(
      precioBase.porcentajeAlAlza(AdelantoDeReserva.PORCENTAJE),
      precioBase,
    );
  }

  /** ¿Hay algo que asentar en el libro? Ver la nota de `desdePrecioBase`. */
  exigeAsiento(): boolean {
    return !this.importe.esCero();
  }

  /**
   * El monto con el signo que espera `transacciones_financieras`.
   *
   * Un PAGO reduce la deuda, luego es negativo. El '-' se concatena sobre la
   * cadena decimal en vez de negar el valor dentro de `Dinero`, porque `Dinero`
   * es deliberadamente sin signo —su `desdeCentavos` rechaza negativos— y
   * ensanchar ese VO para un caso de formato seria cambiar un invariante del
   * sistema entero por una comodidad local.
   */
  aMontoDeLedger(): string {
    return `-${this.importe.aCadenaDecimal()}`;
  }
}
