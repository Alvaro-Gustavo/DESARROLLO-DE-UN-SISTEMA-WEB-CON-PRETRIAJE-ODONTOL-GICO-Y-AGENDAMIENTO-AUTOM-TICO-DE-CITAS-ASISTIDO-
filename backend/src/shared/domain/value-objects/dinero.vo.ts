import { MontoInvalidoError } from '../errors/domain.error';

/**
 * Un importe monetario NO NEGATIVO, representado como un entero de centavos.
 *
 * NUCLEO COMPARTIDO. Nacio en Presupuestos y se movio aqui al abrir el ledger
 * financiero, que necesita la misma aritmetica exacta. Es el mismo criterio que
 * recorrio el `RELOJ`: un concepto deja de pertenecer a un modulo cuando un
 * segundo modulo lo necesita por derecho propio, no por conveniencia.
 *
 * `Dinero` MODELA UNA MAGNITUD, NO UN SALDO: no admite negativos. El ledger
 * expresa la direccion del movimiento con `MontoMovimiento`, que compone esta
 * clase con un signo. La separacion es deliberada —un precio negativo es un
 * error; un asiento negativo es un cobro— y mantenerla evita que un descuido
 * meta un importe negativo donde el negocio no lo admite.
 *
 * POR QUE `bigint` DE CENTAVOS Y NO UN `number`. Los `number` de JavaScript son
 * flotantes IEEE 754 de doble precision, que no pueden representar exactamente
 * la mayoria de fracciones decimales. `0.1 + 0.2` da `0.30000000000000004`, y
 * sobre un presupuesto eso significa que la suma de las lineas no cuadra con el
 * total por unos centavos que nadie sabe explicar. No es un problema teorico:
 * es el bug clasico de todo modulo de facturacion.
 *
 * Trabajando en centavos enteros, cada importe es exacto y la suma es exacta. Se
 * usa `bigint` y no `number` porque, aunque los centavos caben de sobra en el
 * entero seguro de JavaScript, `bigint` hace imposible por construccion que una
 * division o un operador descuidado introduzca una fraccion: el tipo no la
 * admite.
 *
 * POR QUE NO SE USA EL `Decimal` DE PRISMA. Seria exacto igualmente, pero es un
 * tipo del ORM, y el dominio no conoce Prisma. La conversion vive en el
 * adaptador, que es la frontera.
 */
export class Dinero {
  /**
   * Techo heredado de la columna: `DECIMAL(10,2)` admite como maximo
   * 99.999.999,99, es decir, 9.999.999.999 centavos.
   *
   * Se valida en el dominio para que un precio desmedido falle con un mensaje
   * util, y no como un error opaco de desbordamiento numerico del motor.
   */
  static readonly MAXIMO_CENTAVOS = 9_999_999_999n;

  /** Acepta enteros con dos decimales como mucho: '150', '150.5', '150.75'. */
  private static readonly PATRON_DECIMAL = /^(0|[1-9]\d*)(\.\d{1,2})?$/u;

  private constructor(readonly centavos: bigint) {}

  static get CERO(): Dinero {
    return new Dinero(0n);
  }

  /**
   * Construye desde una cadena decimal, que es como viaja el dinero por la API.
   *
   * SE EXIGE UNA CADENA Y NO UN NUMERO, y es deliberado: si el importe llegara
   * como numero JSON, el parser ya lo habria convertido a flotante antes de que
   * este codigo pudiera opinar. Recibirlo como texto conserva exactamente los
   * digitos que escribio el cliente.
   */
  static desdeCadenaDecimal(valor: string): Dinero {
    const limpio = valor.trim();

    if (!Dinero.PATRON_DECIMAL.test(limpio)) {
      throw new MontoInvalidoError(
        `"${valor}" no es un importe valido. Use como maximo dos decimales y ` +
          'punto como separador, por ejemplo 150.00',
      );
    }

    const [entera, decimal = ''] = limpio.split('.');
    // Se rellena a dos digitos para que '150.5' sean 15050 centavos y no 1505.
    const centavos = BigInt(entera) * 100n + BigInt(decimal.padEnd(2, '0'));

    return Dinero.desdeCentavos(centavos);
  }

  static desdeCentavos(centavos: bigint): Dinero {
    if (centavos < 0n) {
      // Refleja el CHECK `precio_unitario >= 0` de la tabla. Un precio negativo
      // no es un descuento: un descuento es una linea propia.
      throw new MontoInvalidoError('Un importe no puede ser negativo');
    }
    if (centavos > Dinero.MAXIMO_CENTAVOS) {
      throw new MontoInvalidoError(
        'El importe supera el maximo admitido de 99999999.99',
      );
    }

    return new Dinero(centavos);
  }

  /**
   * Mapea un valor ya persistido SIN aplicar el techo.
   *
   * Misma razon que en los demas value objects del sistema: si manana se
   * redujera el maximo admitido, las filas escritas bajo la regla anterior
   * tienen que seguir siendo legibles. Validar en lectura convertiria un cambio
   * de reglas en presupuestos historicos imposibles de abrir.
   */
  static desdePersistencia(cadenaDecimal: string): Dinero {
    const [entera, decimal = ''] = cadenaDecimal.trim().split('.');
    return Dinero.desdeCentavosPersistidos(
      BigInt(entera) * 100n + BigInt(decimal.padEnd(2, '0').slice(0, 2)),
    );
  }

  /**
   * Misma excepcion al techo que `desdePersistencia`, pero partiendo de los
   * centavos en vez de la cadena.
   *
   * La necesita `MontoMovimiento.magnitud()`, que tiene el importe ya en
   * centavos con signo y solo quiere quitarselo. Pasar por `desdeCentavos`
   * volveria a aplicar el techo, y entonces un asiento antiguo por encima del
   * maximo actual se podria LEER pero reventaria al formatearlo — es decir,
   * `desdePersistencia` no serviria para nada. El test de dinero por encima del
   * techo existe por eso.
   *
   * Sigue rechazando los negativos: eso no es un limite revisable, es lo que
   * significa la clase.
   */
  static desdeCentavosPersistidos(centavos: bigint): Dinero {
    if (centavos < 0n) {
      throw new MontoInvalidoError('Un importe no puede ser negativo');
    }

    return new Dinero(centavos);
  }

  mas(otro: Dinero): Dinero {
    return Dinero.desdeCentavos(this.centavos + otro.centavos);
  }

  /**
   * Multiplica por una cantidad ENTERA de unidades.
   *
   * No existe division ni multiplicacion por fracciones, y la ausencia es
   * intencional: en cuanto aparece un porcentaje —un descuento, un impuesto—
   * hay que decidir como se redondea el ultimo centavo, y esa decision no debe
   * colarse implicitamente en un operador. Cuando el sistema necesite
   * descuentos, se anadira un metodo que declare su regla de redondeo.
   */
  por(cantidad: number): Dinero {
    if (!Number.isInteger(cantidad) || cantidad < 0) {
      throw new MontoInvalidoError(
        'La cantidad de unidades debe ser un entero no negativo',
      );
    }

    return Dinero.desdeCentavos(this.centavos * BigInt(cantidad));
  }

  /**
   * Fraccion porcentual, REDONDEADA AL ALZA al centavo.
   *
   * Es el metodo que `por` anunciaba que faltaba: «cuando el sistema necesite
   * descuentos, se anadira un metodo que declare su regla de redondeo». Lo
   * necesito el adelanto del 30% de RN-06, y aqui esta la regla declarada.
   *
   * POR QUE AL ALZA Y NO AL CENTAVO MAS CERCANO. El 30% no es un precio, es un
   * MINIMO exigido: la barrera economica que impide acaparar agenda. Con
   * `precioBase = 100.01` el 30% exacto son 30.003 centavos de boliviano, que no
   * existen. Redondear a la baja (30.00) cobraria el 29.997%, un pelo MENOS de lo
   * que la regla exige, y dejaria al sistema incumpliendo su propia norma por un
   * milesimo. Al alza (30.01) cobra un centavo de mas y garantiza
   * `pagado >= 30%` para todo precio posible.
   *
   * El redondeo se hace en aritmetica ENTERA sobre centavos, nunca con
   * flotantes: `ceil(a/b)` se calcula como `(a + b - 1) / b` con bigint, asi que
   * el resultado es exacto y no depende de la precision de un `double`.
   */
  porcentajeAlAlza(porCiento: number): Dinero {
    if (
      !Number.isInteger(porCiento) ||
      porCiento < 0 ||
      porCiento > 100
    ) {
      throw new MontoInvalidoError(
        'El porcentaje debe ser un entero entre 0 y 100',
      );
    }

    const numerador = this.centavos * BigInt(porCiento);
    // Division entera hacia arriba. `this.centavos` nunca es negativo —lo
    // garantiza `desdeCentavos`—, asi que no hace falta tratar el signo.
    const centavos = (numerador + 99n) / 100n;

    return Dinero.desdeCentavos(centavos);
  }

  /** Formato de la API y de la columna: siempre dos decimales. */
  aCadenaDecimal(): string {
    const entera = this.centavos / 100n;
    const decimal = this.centavos % 100n;

    return `${entera}.${decimal.toString().padStart(2, '0')}`;
  }

  esCero(): boolean {
    return this.centavos === 0n;
  }

  equals(otro: Dinero): boolean {
    return this.centavos === otro.centavos;
  }
}

/** Suma exacta de una coleccion de importes. */
export const sumar = (importes: readonly Dinero[]): Dinero =>
  importes.reduce((acumulado, actual) => acumulado.mas(actual), Dinero.CERO);
