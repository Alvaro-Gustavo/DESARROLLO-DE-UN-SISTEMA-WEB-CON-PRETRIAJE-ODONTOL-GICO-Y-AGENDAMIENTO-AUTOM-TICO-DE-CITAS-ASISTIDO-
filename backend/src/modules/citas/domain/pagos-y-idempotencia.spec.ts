import {
  MontoInvalidoError,
  ValorInvalidoError,
} from '../../../shared/domain/errors/domain.error';
import { Dinero } from '../../../shared/domain/value-objects/dinero.vo';
import { AdelantoDeReserva } from './value-objects/adelanto-de-reserva.vo';
import {
  ClaveIdempotencia,
  OPERACION_CONFIRMAR_PAGO_RESERVA,
} from './value-objects/clave-idempotencia.vo';

/*
  PRUEBAS DEL ADELANTO (RN-06) Y DE LA CLAVE DE IDEMPOTENCIA (RN-07).

  Lo que se fija aqui no es que 30% de 150 sean 45 —eso lo haria cualquier
  calculadora— sino las dos decisiones que no son obvias y que, mal tomadas,
  producen un cobro incorrecto en un libro que no admite correcciones: como se
  redondea el ultimo centavo, y con que signo llega el importe al ledger.
*/

const bs = (cadena: string): Dinero => Dinero.desdeCadenaDecimal(cadena);

describe('AdelantoDeReserva — el 30% de RN-06', () => {
  it('calcula el 30% de un precio exacto', () => {
    const adelanto = AdelantoDeReserva.desdePrecioBase(bs('150.00'));

    expect(adelanto.importe.aCadenaDecimal()).toBe('45.00');
    expect(adelanto.precioBase.aCadenaDecimal()).toBe('150.00');
  });

  /*
    EL CASO QUE JUSTIFICA LA REGLA DE REDONDEO.

    30% de 100.01 son 30.003 Bs, y el centavo no se divide. Redondear a la baja
    cobraria el 29.997%, dejando al sistema incumpliendo su propia regla; al alza
    cobra un centavo mas y garantiza que lo pagado nunca es menos del 30%.
  */
  it('redondea AL ALZA cuando el 30% no cae en un centavo exacto', () => {
    expect(
      AdelantoDeReserva.desdePrecioBase(bs('100.01')).importe.aCadenaDecimal(),
    ).toBe('30.01');

    // 0.01 * 30% = 0.003 -> un centavo. Nunca cero: un precio no nulo no puede
    // producir un adelanto nulo, o la barrera economica desapareceria por
    // redondeo.
    expect(
      AdelantoDeReserva.desdePrecioBase(bs('0.01')).importe.aCadenaDecimal(),
    ).toBe('0.01');
  });

  it('el adelanto nunca es menor que el 30% exacto, para cualquier precio', () => {
    for (const precio of [
      '0.01', '0.02', '0.03', '0.07', '1.00', '1.01', '33.33',
      '99.99', '100.01', '150.00', '1500.49', '9999.99',
    ]) {
      const adelanto = AdelantoDeReserva.desdePrecioBase(bs(precio));

      // Comparacion en centavos enteros: 100 * adelanto >= 30 * precio.
      const centavosAdelanto = BigInt(
        adelanto.importe.aCadenaDecimal().replace('.', ''),
      );
      const centavosPrecio = BigInt(precio.replace('.', '').padStart(3, '0'));

      expect(centavosAdelanto * 100n).toBeGreaterThanOrEqual(
        centavosPrecio * 30n,
      );
      // Y nunca se pasa de un centavo: es un redondeo, no un recargo.
      expect((centavosAdelanto - 1n) * 100n).toBeLessThan(centavosPrecio * 30n);
    }
  });

  /*
    EL SIGNO. La convencion del ledger es que un saldo positivo es deuda del
    paciente, asi que un PAGO la reduce y entra negativo. Si este signo se
    invirtiera, confirmar un pago AUMENTARIA la deuda del paciente en el libro.
  */
  it('entrega el monto NEGATIVO al ledger, porque un PAGO reduce la deuda', () => {
    expect(
      AdelantoDeReserva.desdePrecioBase(bs('150.00')).aMontoDeLedger(),
    ).toBe('-45.00');
  });

  it('expone el importe en POSITIVO, que es lo que se le dice al paciente', () => {
    const adelanto = AdelantoDeReserva.desdePrecioBase(bs('150.00'));

    expect(adelanto.importe.aCadenaDecimal()).toBe('45.00');
    expect(adelanto.importe.aCadenaDecimal()).not.toContain('-');
  });

  /*
    EL TRATAMIENTO GRATUITO. `transacciones_financieras_monto_check` prohibe el
    importe cero, asi que una consulta de valoracion gratuita no puede producir
    asiento — pero SI debe poder confirmarse.
  */
  it('un precio de cero no exige asiento en el libro', () => {
    const adelanto = AdelantoDeReserva.desdePrecioBase(bs('0.00'));

    expect(adelanto.importe.aCadenaDecimal()).toBe('0.00');
    expect(adelanto.exigeAsiento()).toBe(false);
  });

  it('cualquier precio no nulo SI exige asiento', () => {
    expect(AdelantoDeReserva.desdePrecioBase(bs('0.01')).exigeAsiento()).toBe(
      true,
    );
  });

  it('el porcentaje es un entero, no un flotante', () => {
    expect(AdelantoDeReserva.PORCENTAJE).toBe(30);
    expect(Number.isInteger(AdelantoDeReserva.PORCENTAJE)).toBe(true);
  });
});

describe('Dinero.porcentajeAlAlza — la regla que `por` anunciaba que faltaba', () => {
  it('no admite porcentajes fraccionarios', () => {
    expect(() => bs('100.00').porcentajeAlAlza(30.5)).toThrow(
      MontoInvalidoError,
    );
  });

  it('no admite porcentajes fuera de 0..100', () => {
    expect(() => bs('100.00').porcentajeAlAlza(-1)).toThrow(MontoInvalidoError);
    expect(() => bs('100.00').porcentajeAlAlza(101)).toThrow(MontoInvalidoError);
  });

  it('el 100% devuelve el importe entero y el 0% devuelve cero', () => {
    expect(bs('77.77').porcentajeAlAlza(100).aCadenaDecimal()).toBe('77.77');
    expect(bs('77.77').porcentajeAlAlza(0).aCadenaDecimal()).toBe('0.00');
  });

  /*
    La prueba de que la aritmetica es exacta y no flotante. Con `double`,
    0.07 * 30 / 100 da 0.020999999999999998, que redondeado a la baja seria
    0.02 — y al alza, por el error de representacion, podria dar 0.03 cuando el
    valor exacto (0.021) tambien exige 0.03. El calculo en bigint no tiene ese
    margen de duda.
  */
  it('no sufre el error de redondeo de los flotantes', () => {
    expect(bs('0.07').porcentajeAlAlza(30).aCadenaDecimal()).toBe('0.03');
    expect(bs('0.10').porcentajeAlAlza(30).aCadenaDecimal()).toBe('0.03');
    expect(bs('0.20').porcentajeAlAlza(30).aCadenaDecimal()).toBe('0.06');
  });
});

describe('ClaveIdempotencia — RN-07', () => {
  const UUID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

  it('acepta un UUID, que es la forma esperada', () => {
    expect(ClaveIdempotencia.crear(UUID).valor).toBe(UUID);
  });

  /*
    SE RECORTA ANTES DE COMPARAR. Un cliente que arrastra un salto de linea al
    copiar la cabecera esta haciendo el MISMO intento; si el espacio produjera una
    clave distinta, la proteccion no se aplicaria justo cuando mas se necesita.
  */
  it('recorta los espacios: el mismo intento no cambia por un salto de linea', () => {
    expect(ClaveIdempotencia.crear(`  ${UUID}\n`).valor).toBe(UUID);
    expect(
      ClaveIdempotencia.crear(` ${UUID} `).equals(
        ClaveIdempotencia.crear(UUID),
      ),
    ).toBe(true);
  });

  it('rechaza la ausencia de clave', () => {
    for (const vacio of [undefined, null, '', '   ']) {
      expect(() => ClaveIdempotencia.crear(vacio)).toThrow(ValorInvalidoError);
    }
  });

  it('rechaza lo que no es una cadena', () => {
    for (const noCadena of [42, {}, [], true]) {
      expect(() => ClaveIdempotencia.crear(noCadena)).toThrow(
        ValorInvalidoError,
      );
    }
  });

  /*
    EL CASO DEGENERADO QUE JUSTIFICA LA LONGITUD MINIMA. Un cliente mal
    programado que enviara siempre '1' convertiria la tabla en un candado
    permanente: su primera confirmacion funcionaria y todas las demas devolverian
    esa misma, sin cobrar nunca mas.
  */
  it('rechaza claves demasiado cortas para ser unicas por intento', () => {
    expect(() => ClaveIdempotencia.crear('1')).toThrow(ValorInvalidoError);
    expect(() => ClaveIdempotencia.crear('abc')).toThrow(ValorInvalidoError);
    expect(() =>
      ClaveIdempotencia.crear('a'.repeat(ClaveIdempotencia.LONGITUD_MINIMA - 1)),
    ).toThrow(ValorInvalidoError);

    expect(
      ClaveIdempotencia.crear('a'.repeat(ClaveIdempotencia.LONGITUD_MINIMA))
        .valor.length,
    ).toBe(ClaveIdempotencia.LONGITUD_MINIMA);
  });

  /*
    EL LIMITE ALTO ES EL DE LA COLUMNA, VARCHAR(120). Validarlo aqui convierte un
    22001 del motor —con la transaccion ya abierta— en un 400 que se explica.
  */
  it('rechaza claves mas largas que la columna', () => {
    const justa = 'a'.repeat(ClaveIdempotencia.LONGITUD_MAXIMA);
    expect(ClaveIdempotencia.crear(justa).valor.length).toBe(120);

    expect(() =>
      ClaveIdempotencia.crear('a'.repeat(ClaveIdempotencia.LONGITUD_MAXIMA + 1)),
    ).toThrow(ValorInvalidoError);
  });

  it('rechaza caracteres que darian estructura a un identificador opaco', () => {
    for (const malo of [
      'clave con espacios',
      'clave/con/barras',
      'clave{json}',
      "clave'injection",
      'clave\tcon\ttabs',
    ]) {
      expect(() => ClaveIdempotencia.crear(malo)).toThrow(ValorInvalidoError);
    }
  });

  it('admite el juego de caracteres de un identificador opaco', () => {
    for (const bueno of [
      'confirmar:cita:0001',
      'abc_DEF-123',
      '00000000-0000-4000-8000-000000000000',
    ]) {
      expect(ClaveIdempotencia.crear(bueno).valor).toBe(bueno);
    }
  });

  /*
    LA OPERACION CABE EN SU COLUMNA, VARCHAR(80). Es una constante, asi que esta
    prueba no puede fallar por datos de entrada: falla si alguien renombra la
    operacion a algo que el motor truncaria.
  */
  it('el nombre de la operacion cabe en claves_idempotencia.operacion', () => {
    expect(OPERACION_CONFIRMAR_PAGO_RESERVA.length).toBeGreaterThan(0);
    expect(OPERACION_CONFIRMAR_PAGO_RESERVA.length).toBeLessThanOrEqual(80);
  });
});
