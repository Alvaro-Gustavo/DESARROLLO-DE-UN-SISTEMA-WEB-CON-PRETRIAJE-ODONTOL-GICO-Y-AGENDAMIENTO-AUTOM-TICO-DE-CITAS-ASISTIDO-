import { MontoInvalidoError } from '../../../../shared/domain/errors/domain.error';
import { Dinero } from '../../../../shared/domain/value-objects/dinero.vo';

/**
 * El monto de un asiento del ledger: una magnitud CON SIGNO y distinta de cero.
 *
 * POR QUE NO SE USA `Dinero` DIRECTAMENTE. `Dinero` modela una magnitud y
 * rechaza los negativos, que es exactamente lo que se quiere en un precio: un
 * precio negativo es un error, no un descuento. Un asiento contable es otra
 * cosa: el signo es su informacion principal —dice en que direccion se movio la
 * cuenta— y la columna lo admite (`CHECK (monto <> 0)`, no `> 0`).
 *
 * En vez de relajar `Dinero` para que acepte negativos, que habria dejado
 * entrar importes negativos en los presupuestos, esta clase lo COMPONE: delega
 * en el todo el parseo, el techo de la columna y el formateo, y solo anade el
 * signo. Asi las dos reglas conviven sin que ninguna ceda.
 *
 * POR QUE SE PROHIBE EL CERO. Lo impone `transacciones_financieras_monto_check`.
 * Un asiento de importe cero no mueve la cuenta pero si ocupa una fila del
 * ledger, y como el ledger es inmutable esa fila no se puede retirar despues.
 */
export class MontoMovimiento {
  /** Signo y digitos: '-500.00', '500', '0.01'. El cero se rechaza aparte. */
  private static readonly PATRON_CON_SIGNO = /^-?\d+(\.\d{1,2})?$/u;

  private constructor(readonly centavos: bigint) {}

  /**
   * Construye desde la cadena decimal con la que el monto viaja por la API.
   *
   * Se exige cadena y no numero por la misma razon que en `Dinero`: un numero
   * JSON ya habria pasado por el parser flotante antes de que este codigo
   * pudiera opinar.
   */
  static desdeCadenaDecimal(valor: string): MontoMovimiento {
    const limpio = valor.trim();

    if (!MontoMovimiento.PATRON_CON_SIGNO.test(limpio)) {
      throw new MontoInvalidoError(
        `"${valor}" no es un monto valido. Use como maximo dos decimales, ` +
          'punto como separador y un signo menos inicial para los movimientos ' +
          'que reducen la deuda, por ejemplo -150.00',
      );
    }

    const negativo = limpio.startsWith('-');
    // Delega en Dinero: el techo de DECIMAL(10,2) y el formato los valida el.
    const magnitud = Dinero.desdeCadenaDecimal(
      negativo ? limpio.slice(1) : limpio,
    );

    return MontoMovimiento.desdeCentavos(
      negativo ? -magnitud.centavos : magnitud.centavos,
    );
  }

  static desdeCentavos(centavos: bigint): MontoMovimiento {
    if (centavos === 0n) {
      throw new MontoInvalidoError(
        'Un movimiento financiero no puede ser de importe cero',
      );
    }

    // Vuelve a pasar la magnitud por Dinero para heredar el techo de la columna
    // sin duplicar la constante aqui.
    Dinero.desdeCentavos(centavos < 0n ? -centavos : centavos);

    return new MontoMovimiento(centavos);
  }

  /**
   * Mapea un valor ya persistido SIN aplicar el techo, igual que
   * `Dinero.desdePersistencia` y por el mismo motivo: si manana se redujera el
   * maximo admitido, los asientos escritos bajo la regla anterior tienen que
   * seguir siendo legibles. En un ledger inmutable eso no es una comodidad, es
   * un requisito: esas filas no se pueden reescribir para adaptarlas.
   */
  static desdePersistencia(cadenaDecimal: string): MontoMovimiento {
    const limpio = cadenaDecimal.trim();
    const negativo = limpio.startsWith('-');
    const magnitud = Dinero.desdePersistencia(
      negativo ? limpio.slice(1) : limpio,
    );

    return new MontoMovimiento(
      negativo ? -magnitud.centavos : magnitud.centavos,
    );
  }

  /** El importe sin signo. Es lo que se muestra junto a la etiqueta del tipo. */
  magnitud(): Dinero {
    // Sin techo a proposito: este monto YA existe —o viene de la tabla, o se
    // valido al construirlo— y aplicarlo aqui haria estallar el formateo de los
    // asientos antiguos que superen el maximo vigente. Ver
    // `Dinero.desdeCentavosPersistidos`.
    return Dinero.desdeCentavosPersistidos(
      this.centavos < 0n ? -this.centavos : this.centavos,
    );
  }

  esPositivo(): boolean {
    return this.centavos > 0n;
  }

  esNegativo(): boolean {
    return this.centavos < 0n;
  }

  /** Formato de la API y de la columna: signo cuando toca, siempre 2 decimales. */
  aCadenaDecimal(): string {
    const signo = this.esNegativo() ? '-' : '';
    return `${signo}${this.magnitud().aCadenaDecimal()}`;
  }

  equals(otro: MontoMovimiento): boolean {
    return this.centavos === otro.centavos;
  }
}
