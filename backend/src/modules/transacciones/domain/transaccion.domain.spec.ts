import { MontoInvalidoError } from '../../../shared/domain/errors/domain.error';
import { TransaccionFinanciera } from './entities/transaccion-financiera.entity';
import {
  AjusteSinOrigenError,
  ReferenciaAOrigenNoAdmitidaError,
  SignoDeMovimientoInvalidoError,
} from './errors/transacciones.errors';
import { MontoMovimiento } from './value-objects/monto-movimiento.vo';
import { TipoMovimientoFinanciero } from './value-objects/tipo-movimiento.vo';

const UUID_A = '11111111-1111-4111-8111-111111111111';
const UUID_B = '22222222-2222-4222-8222-222222222222';

describe('MontoMovimiento', () => {
  describe('parseo de la cadena decimal', () => {
    it.each([
      ['150', 15000n],
      ['150.5', 15050n],
      ['150.75', 15075n],
      ['0.01', 1n],
      ['-150', -15000n],
      ['-150.75', -15075n],
      ['-0.01', -1n],
    ])('%s son %s centavos', (entrada, esperado) => {
      expect(MontoMovimiento.desdeCadenaDecimal(entrada).centavos).toBe(
        esperado,
      );
    });

    /**
     * '150.5' son 15050 centavos y no 1505. Es el error de relleno que convierte
     * cincuenta centavos en cinco, y en un ledger inmutable se queda escrito.
     */
    it('rellena el decimal a dos digitos', () => {
      expect(MontoMovimiento.desdeCadenaDecimal('-7.5').aCadenaDecimal()).toBe(
        '-7.50',
      );
    });

    it.each([
      ['', 'cadena vacia'],
      ['abc', 'texto'],
      ['1.234', 'tres decimales'],
      ['1,50', 'coma como separador'],
      ['--5', 'doble signo'],
      ['5-', 'signo al final'],
      ['+5', 'signo mas explicito'],
      ['1e3', 'notacion cientifica'],
      ['Infinity', 'infinito'],
    ])('rechaza %s (%s)', (entrada) => {
      expect(() => MontoMovimiento.desdeCadenaDecimal(entrada)).toThrow(
        MontoInvalidoError,
      );
    });

    /**
     * Lo impone `transacciones_financieras_monto_check`. Un asiento de importe
     * cero no mueve la cuenta pero ocupa una fila que ya no se puede retirar.
     */
    it.each(['0', '0.00', '-0', '-0.00'])('rechaza el cero: %s', (entrada) => {
      expect(() => MontoMovimiento.desdeCadenaDecimal(entrada)).toThrow(
        MontoInvalidoError,
      );
    });

    /** El techo lo hereda de Dinero, que lo hereda de DECIMAL(10,2). */
    it('rechaza un importe por encima del techo de la columna', () => {
      expect(() =>
        MontoMovimiento.desdeCadenaDecimal('100000000.00'),
      ).toThrow(MontoInvalidoError);
    });

    it('rechaza ese mismo techo tambien en negativo', () => {
      expect(() =>
        MontoMovimiento.desdeCadenaDecimal('-100000000.00'),
      ).toThrow(MontoInvalidoError);
    });
  });

  describe('signo', () => {
    it('reconoce el positivo', () => {
      const monto = MontoMovimiento.desdeCadenaDecimal('10.00');
      expect(monto.esPositivo()).toBe(true);
      expect(monto.esNegativo()).toBe(false);
    });

    it('reconoce el negativo', () => {
      const monto = MontoMovimiento.desdeCadenaDecimal('-10.00');
      expect(monto.esNegativo()).toBe(true);
      expect(monto.esPositivo()).toBe(false);
    });

    it('la magnitud descarta el signo', () => {
      expect(
        MontoMovimiento.desdeCadenaDecimal('-42.35').magnitud().aCadenaDecimal(),
      ).toBe('42.35');
    });
  });

  describe('formato de salida', () => {
    it.each([
      ['150.00', '150.00'],
      ['-150.00', '-150.00'],
      ['7', '7.00'],
      ['-0.05', '-0.05'],
    ])('%s se emite como %s', (entrada, esperado) => {
      expect(MontoMovimiento.desdeCadenaDecimal(entrada).aCadenaDecimal()).toBe(
        esperado,
      );
    });
  });

  /**
   * La lectura NO aplica el techo, a diferencia de la escritura.
   *
   * En un ledger inmutable esto no es una comodidad: si manana se redujera el
   * maximo, las filas antiguas no se pueden reescribir para adaptarlas, asi que
   * validar al leer las volveria ilegibles para siempre.
   */
  describe('desdePersistencia', () => {
    it('lee un importe por encima del techo actual', () => {
      expect(
        MontoMovimiento.desdePersistencia('999999999.99').aCadenaDecimal(),
      ).toBe('999999999.99');
    });

    it('conserva el signo', () => {
      expect(MontoMovimiento.desdePersistencia('-300.00').centavos).toBe(
        -30000n,
      );
    });
  });
});

/**
 * Las reglas del asiento.
 *
 * Se prueban sobre `exigirCoherencia` y no sobre `crear`, porque es
 * `exigirCoherencia` la que se invoca de verdad antes de escribir: `crear` no
 * esta en el camino de escritura, igual que ocurria en Fichas Clinicas y en
 * Presupuestos.
 */
describe('TransaccionFinanciera.exigirCoherencia', () => {
  const positivo = MontoMovimiento.desdeCadenaDecimal('500.00');
  const negativo = MontoMovimiento.desdeCadenaDecimal('-500.00');

  describe('signo segun el tipo', () => {
    it('acepta un CARGO positivo', () => {
      expect(() =>
        TransaccionFinanciera.exigirCoherencia(
          TipoMovimientoFinanciero.CARGO,
          positivo,
          null,
        ),
      ).not.toThrow();
    });

    it('rechaza un CARGO negativo', () => {
      expect(() =>
        TransaccionFinanciera.exigirCoherencia(
          TipoMovimientoFinanciero.CARGO,
          negativo,
          null,
        ),
      ).toThrow(SignoDeMovimientoInvalidoError);
    });

    it('acepta un PAGO negativo', () => {
      expect(() =>
        TransaccionFinanciera.exigirCoherencia(
          TipoMovimientoFinanciero.PAGO,
          negativo,
          null,
        ),
      ).not.toThrow();
    });

    it('rechaza un PAGO positivo', () => {
      expect(() =>
        TransaccionFinanciera.exigirCoherencia(
          TipoMovimientoFinanciero.PAGO,
          positivo,
          null,
        ),
      ).toThrow(SignoDeMovimientoInvalidoError);
    });

    it('rechaza un REEMBOLSO negativo', () => {
      expect(() =>
        TransaccionFinanciera.exigirCoherencia(
          TipoMovimientoFinanciero.REEMBOLSO,
          negativo,
          null,
        ),
      ).toThrow(SignoDeMovimientoInvalidoError);
    });

    it.each([
      ['positivo', positivo],
      ['negativo', negativo],
    ])('acepta un AJUSTE %s', (_etiqueta, monto) => {
      expect(() =>
        TransaccionFinanciera.exigirCoherencia(
          TipoMovimientoFinanciero.AJUSTE,
          monto,
          UUID_A,
        ),
      ).not.toThrow();
    });
  });

  describe('referencia al asiento de origen', () => {
    it('un AJUSTE sin origen se rechaza (H-06)', () => {
      expect(() =>
        TransaccionFinanciera.exigirCoherencia(
          TipoMovimientoFinanciero.AJUSTE,
          positivo,
          null,
        ),
      ).toThrow(AjusteSinOrigenError);
    });

    it.each([TipoMovimientoFinanciero.CARGO, TipoMovimientoFinanciero.PAGO])(
      'un %s que referencia otro asiento se rechaza',
      (tipo) => {
        const monto =
          tipo === TipoMovimientoFinanciero.CARGO ? positivo : negativo;

        expect(() =>
          TransaccionFinanciera.exigirCoherencia(tipo, monto, UUID_A),
        ).toThrow(ReferenciaAOrigenNoAdmitidaError);
      },
    );

    it('un REEMBOLSO puede referenciar el pago que devuelve', () => {
      expect(() =>
        TransaccionFinanciera.exigirCoherencia(
          TipoMovimientoFinanciero.REEMBOLSO,
          positivo,
          UUID_A,
        ),
      ).not.toThrow();
    });

    it('un REEMBOLSO tambien puede no referenciar ninguno', () => {
      expect(() =>
        TransaccionFinanciera.exigirCoherencia(
          TipoMovimientoFinanciero.REEMBOLSO,
          positivo,
          null,
        ),
      ).not.toThrow();
    });

    it('rechaza una referencia que no es un UUID', () => {
      expect(() =>
        TransaccionFinanciera.exigirCoherencia(
          TipoMovimientoFinanciero.AJUSTE,
          positivo,
          'no-es-un-uuid',
        ),
      ).toThrow();
    });
  });
});

describe('TransaccionFinanciera', () => {
  const base = {
    id: UUID_A,
    pacienteId: UUID_B,
    citaId: null,
    registradoPor: UUID_B,
    registradoEn: new Date('2026-09-17T10:00:00.000Z'),
  };

  it('reconstituir NO valida: mapea la fila tal cual', () => {
    // Un CARGO negativo es incoherente, pero si esa fila existiera en la tabla
    // habria que poder leerla. El ledger es inmutable: no se puede corregir
    // rechazandola en lectura, solo dejar de poder consultarla.
    expect(() =>
      TransaccionFinanciera.reconstituir({
        ...base,
        tipoMovimiento: TipoMovimientoFinanciero.CARGO,
        monto: MontoMovimiento.desdeCadenaDecimal('-1.00'),
        transaccionCorregidaId: null,
      }),
    ).not.toThrow();
  });

  it('esCorrectivo distingue un ajuste de un asiento de origen', () => {
    const cargo = TransaccionFinanciera.crear({
      ...base,
      tipoMovimiento: TipoMovimientoFinanciero.CARGO,
      monto: MontoMovimiento.desdeCadenaDecimal('100.00'),
      transaccionCorregidaId: null,
    });
    const ajuste = TransaccionFinanciera.crear({
      ...base,
      tipoMovimiento: TipoMovimientoFinanciero.AJUSTE,
      monto: MontoMovimiento.desdeCadenaDecimal('-100.00'),
      transaccionCorregidaId: UUID_B,
    });

    expect(cargo.esCorrectivo()).toBe(false);
    expect(ajuste.esCorrectivo()).toBe(true);
  });

  /**
   * La entidad no expone NINGUNA via de mutacion, y no es un detalle de estilo:
   * los triggers de la tabla rechazan UPDATE y DELETE con SQLSTATE 23001, asi
   * que un setter prometeria algo que el motor deniega siempre.
   */
  it('no expone metodos que cambien su estado', () => {
    const asiento = TransaccionFinanciera.crear({
      ...base,
      tipoMovimiento: TipoMovimientoFinanciero.CARGO,
      monto: MontoMovimiento.desdeCadenaDecimal('100.00'),
      transaccionCorregidaId: null,
    });

    const mutadores = Object.getOwnPropertyNames(
      Object.getPrototypeOf(asiento),
    ).filter((nombre) => /^(set|cambiar|actualizar|anular|corregir)/u.test(nombre));

    expect(mutadores).toEqual([]);
  });
});
