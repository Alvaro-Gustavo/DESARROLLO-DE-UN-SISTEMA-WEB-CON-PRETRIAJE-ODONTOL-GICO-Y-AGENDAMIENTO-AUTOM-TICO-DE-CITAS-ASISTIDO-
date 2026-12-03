import { MontoInvalidoError } from './errors/domain.error';
import { Dinero, sumar } from './value-objects/dinero.vo';

/**
 * Aritmetica monetaria exacta.
 *
 * El primer bloque es la razon de existir del value object: demuestra que la
 * representacion en centavos enteros no sufre el error de redondeo que arruina
 * cualquier calculo de dinero hecho con flotantes de JavaScript.
 */
describe('Dinero', () => {
  describe('Por que no se usan flotantes', () => {
    it('el flotante falla donde el value object acierta', () => {
      // Deja constancia del problema que se esta evitando, en vez de solo
      // afirmar que la solucion funciona.
      expect(0.1 + 0.2).not.toBe(0.3);

      const suma = Dinero.desdeCadenaDecimal('0.10').mas(
        Dinero.desdeCadenaDecimal('0.20'),
      );
      expect(suma.aCadenaDecimal()).toBe('0.30');
    });

    it('cien sumas de un centimo dan exactamente un peso', () => {
      // Con flotantes, acumular 0.01 cien veces NO da 1.
      const centimos = Array.from({ length: 100 }, () =>
        Dinero.desdeCadenaDecimal('0.01'),
      );
      expect(sumar(centimos).aCadenaDecimal()).toBe('1.00');
    });

    it('un precio con decimales por una cantidad grande es exacto', () => {
      const total = Dinero.desdeCadenaDecimal('19.99').por(3);
      expect(total.aCadenaDecimal()).toBe('59.97');
    });
  });

  describe('Construccion desde cadena decimal', () => {
    it.each([
      ['150', '150.00'],
      ['150.5', '150.50'],
      ['150.75', '150.75'],
      ['0', '0.00'],
      ['0.01', '0.01'],
      ['99999999.99', '99999999.99'],
    ])('normaliza "%s" a "%s"', (entrada, esperado) => {
      expect(Dinero.desdeCadenaDecimal(entrada).aCadenaDecimal()).toBe(esperado);
    });

    it('un decimal suelto se rellena a dos digitos, no se lee como centavos', () => {
      // '150.5' son 15050 centavos, no 1505. Es el error tipico al parsear a mano.
      expect(Dinero.desdeCadenaDecimal('150.5').centavos).toBe(15050n);
    });

    it.each([
      '150.123',
      '-10',
      '1e5',
      'abc',
      '',
      '150,50',
      '.5',
      '01',
      ' ',
    ])('rechaza "%s"', (entrada) => {
      expect(() => Dinero.desdeCadenaDecimal(entrada)).toThrow(MontoInvalidoError);
    });

    it('tolera espacios alrededor', () => {
      expect(Dinero.desdeCadenaDecimal('  150.00  ').aCadenaDecimal()).toBe(
        '150.00',
      );
    });
  });

  describe('Limites heredados de la columna DECIMAL(10,2)', () => {
    it('acepta el maximo exacto', () => {
      expect(Dinero.desdeCentavos(Dinero.MAXIMO_CENTAVOS).aCadenaDecimal()).toBe(
        '99999999.99',
      );
    });

    it('rechaza un centavo por encima del maximo', () => {
      expect(() =>
        Dinero.desdeCentavos(Dinero.MAXIMO_CENTAVOS + 1n),
      ).toThrow(MontoInvalidoError);
    });

    it('rechaza importes negativos: un descuento es una linea, no un precio', () => {
      expect(() => Dinero.desdeCentavos(-1n)).toThrow(MontoInvalidoError);
    });

    it('una multiplicacion que desbordaria el maximo falla al construir', () => {
      // El desbordamiento se detecta al crear el resultado, no se silencia.
      expect(() => Dinero.desdeCadenaDecimal('99999999.99').por(2)).toThrow(
        MontoInvalidoError,
      );
    });
  });

  describe('Multiplicacion por cantidad entera', () => {
    it('multiplicar por cero da cero', () => {
      expect(Dinero.desdeCadenaDecimal('150.00').por(0).esCero()).toBe(true);
    });

    it('rechaza cantidades fraccionarias', () => {
      // No existe multiplicacion por fracciones a proposito: en cuanto aparece
      // un porcentaje hay que decidir como se redondea el ultimo centavo, y esa
      // decision no debe colarse en un operador.
      expect(() => Dinero.desdeCadenaDecimal('10.00').por(1.5)).toThrow(
        MontoInvalidoError,
      );
    });

    it('rechaza cantidades negativas', () => {
      expect(() => Dinero.desdeCadenaDecimal('10.00').por(-1)).toThrow(
        MontoInvalidoError,
      );
    });
  });

  describe('Suma de colecciones', () => {
    it('una coleccion vacia suma cero', () => {
      expect(sumar([]).esCero()).toBe(true);
    });

    it('suma varias lineas de forma exacta', () => {
      const total = sumar([
        Dinero.desdeCadenaDecimal('150.00'),
        Dinero.desdeCadenaDecimal('75.50'),
        Dinero.desdeCadenaDecimal('0.49'),
      ]);
      expect(total.aCadenaDecimal()).toBe('225.99');
    });
  });

  describe('desdePersistencia no aplica el techo', () => {
    it('admite un valor que desdeCentavos rechazaria', () => {
      // Si manana se redujera el maximo, los presupuestos historicos tienen que
      // seguir siendo legibles. Validar en lectura los volveria inaccesibles.
      const grande = Dinero.desdePersistencia('999999999.99');
      expect(grande.aCadenaDecimal()).toBe('999999999.99');
    });
  });

  describe('Igualdad', () => {
    it('compara por valor, no por identidad', () => {
      expect(
        Dinero.desdeCadenaDecimal('10.00').equals(
          Dinero.desdeCadenaDecimal('10.0'),
        ),
      ).toBe(true);
    });
  });
});
