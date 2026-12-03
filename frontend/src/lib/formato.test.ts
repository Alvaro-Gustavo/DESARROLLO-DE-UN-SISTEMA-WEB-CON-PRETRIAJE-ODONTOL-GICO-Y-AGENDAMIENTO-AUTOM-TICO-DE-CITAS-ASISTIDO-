import {
  formatearDuracion,
  formatearImporte,
  sentidoDelMovimiento,
  sumarImportes,
} from './formato';

/**
 * Aritmetica y formato de dinero.
 *
 * SE PRUEBA ESTO PRIMERO porque es donde un fallo cuesta dinero real y donde la
 * implementacion se tomo molestias que solo tienen sentido si se sostienen: todo
 * el modulo opera sobre CADENAS y `BigInt`, nunca sobre `number`, para que el
 * flotante IEEE 754 no reintroduzca al final el error de redondeo que la base,
 * el dominio y la API se cuidaron de evitar.
 *
 * Varias de estas pruebas fallarian si alguien "simplificara" el codigo pasando
 * por `Number(...)`. Esa es exactamente su razon de ser.
 */
describe('formatearImporte', () => {
  it('agrupa los miles y usa coma decimal, con dos decimales siempre', () => {
    expect(formatearImporte('1234567.05')).toBe('Bs 1.234.567,05');
    expect(formatearImporte('150.00')).toBe('Bs 150,00');
  });

  it('completa los decimales que falten en vez de recortar el importe', () => {
    // "150.5" son 150 con 50 centavos, no 150 con 5.
    expect(formatearImporte('150.5')).toBe('Bs 150,50');
    expect(formatearImporte('150')).toBe('Bs 150,00');
  });

  it('coloca el signo negativo ANTES de la moneda', () => {
    /*
      `-Bs 80,00`, no `Bs -80,00`. Se fija aqui porque las dos formas son
      legibles y sin una prueba nadie sabria cual es la vigente: el dia que
      alguien la cambie, este test lo hara visible en vez de dejar que dos
      pantallas muestren el mismo saldo de dos maneras.
    */
    expect(formatearImporte('-80.00')).toBe('-Bs 80,00');
  });

  it('NO pierde precision en importes que el flotante no representa exacto', () => {
    /*
      `Number('0.1') + Number('0.2')` da 0.30000000000000004. Este modulo opera
      sobre el texto, asi que el importe llega intacto. Si alguien reescribiera
      la funcion pasando por `Number`, este caso lo delataria.
    */
    expect(formatearImporte('0.10')).toBe('Bs 0,10');
    expect(formatearImporte('9007199254740993.99')).toBe(
      'Bs 9.007.199.254.740.993,99',
    );
  });

  it('admite otra moneda sin tocar el formato numerico', () => {
    expect(formatearImporte('1000.00', 'USD')).toBe('USD 1.000,00');
  });
});

describe('sumarImportes', () => {
  it('suma en centavos enteros, sin error de coma flotante', () => {
    // El caso canonico: 0.1 + 0.2 en flotante no da 0.3.
    expect(sumarImportes(['0.10', '0.20'])).toBe('0.30');
  });

  it('suma una lista larga sin acumular desviacion', () => {
    const diez = Array.from({ length: 10 }, () => '0.10');
    expect(sumarImportes(diez)).toBe('1.00');
  });

  it('compensa positivos con negativos', () => {
    expect(sumarImportes(['150.00', '-50.00'])).toBe('100.00');
    expect(sumarImportes(['80.00', '-80.00'])).toBe('0.00');
  });

  it('devuelve un negativo bien formado cuando el total baja de cero', () => {
    expect(sumarImportes(['10.00', '-30.50'])).toBe('-20.50');
  });

  it('DESCARTA los importes mal formados en vez de producir NaN', () => {
    /*
      Es la decision que documenta el modulo: «una suma corrupta es peor que una
      suma que falta». Con coma, vacio o notacion cientifica, el sumando se
      ignora y el resto sigue cuadrando.
    */
    expect(sumarImportes(['100.00', '1,50', '', '1e5', '50.00'])).toBe('150.00');
  });

  it('una lista vacia suma cero, no cadena vacia', () => {
    expect(sumarImportes([])).toBe('0.00');
  });

  it('mantiene la exactitud por encima del entero seguro de JavaScript', () => {
    /*
      9007199254740991 es Number.MAX_SAFE_INTEGER. Por encima, `number` deja de
      distinguir enteros consecutivos; `BigInt` no. Una clinica no factura estas
      cifras, pero si la suma es exacta aqui lo es en cualquier caso real.
    */
    expect(sumarImportes(['90071992547409.91', '0.01'])).toBe(
      '90071992547409.92',
    );
  });
});

describe('formatearDuracion', () => {
  it('muestra minutos por debajo de la hora', () => {
    expect(formatearDuracion(5)).toBe('5 min');
    expect(formatearDuracion(59)).toBe('59 min');
  });

  it('pasa a horas para que nadie tenga que dividir mentalmente', () => {
    expect(formatearDuracion(90)).toBe('1 h 30 min');
    expect(formatearDuracion(480)).toBe('8 h');
  });

  it('omite los minutos cuando son exactos', () => {
    expect(formatearDuracion(60)).toBe('1 h');
    expect(formatearDuracion(120)).toBe('2 h');
  });
});

describe('sentidoDelMovimiento', () => {
  it('un negativo REDUCE la deuda: es un pago recibido', () => {
    /*
      El saldo es lo que el paciente debe. Que un negativo sea "bueno" es la
      razon por la que esta funcion existe: sin ella, cada componente decidiria
      por su cuenta que el rojo es malo y pintaria un pago como una alerta.
    */
    expect(sentidoDelMovimiento('-150.00')).toBe('reduce-deuda');
  });

  it('un positivo aumenta la deuda', () => {
    expect(sentidoDelMovimiento('150.00')).toBe('aumenta-deuda');
    expect(sentidoDelMovimiento('0.00')).toBe('aumenta-deuda');
  });
});
