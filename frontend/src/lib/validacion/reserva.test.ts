import {
  ANTICIPACION_MINIMA_MINUTOS,
  MOTIVO_EN_PALABRAS,
  PORCENTAJE_DE_ADELANTO,
  adelantoDe,
  fechasOfrecidas,
  finDeLaReserva,
  minutosRestantesDe,
  plazoEnPalabras,
} from './reserva';

/*
  La regla mas facil de romper de la pantalla de reserva es el calculo del
  adelanto, y es la que mas cuesta detectar: una diferencia de un centavo entre lo
  que la pantalla anuncia y lo que el libro asienta no rompe nada tecnico, pero
  deja a la interfaz y a la contabilidad diciendo cosas distintas sobre dinero.

  Estas pruebas fijan ese calculo contra el del servidor, incluido el redondeo.
*/

describe('adelantoDe — el 30% de RN-06', () => {
  it('calcula el 30% de un precio exacto', () => {
    expect(adelantoDe('150.00')).toBe('45.00');
    expect(adelantoDe('1000.00')).toBe('300.00');
  });

  /*
    EL REDONDEO AL ALZA, QUE DEBE COINCIDIR CON EL SERVIDOR.

    30% de 100.01 son 30.003. El backend redondea al alza porque el 30% es un
    MINIMO exigido; si aqui se redondeara a la baja, la pantalla diria 30.00 y
    recepcion cobraria 30.01.
  */
  it('redondea AL ALZA, igual que el backend', () => {
    expect(adelantoDe('100.01')).toBe('30.01');
    expect(adelantoDe('0.01')).toBe('0.01');
    expect(adelantoDe('0.07')).toBe('0.03');
    expect(adelantoDe('0.10')).toBe('0.03');
  });

  it('nunca devuelve menos del 30% exacto, para cualquier precio', () => {
    for (const precio of [
      '0.01', '0.02', '0.03', '1.00', '1.01', '33.33',
      '99.99', '100.01', '150.00', '1500.49', '9999.99',
    ]) {
      const adelanto = adelantoDe(precio) as string;

      const centavosAdelanto = BigInt(adelanto.replace('.', ''));
      const centavosPrecio = BigInt(precio.replace('.', ''));

      expect(centavosAdelanto * 100n).toBeGreaterThanOrEqual(
        centavosPrecio * 30n,
      );
      // Y no se pasa de un centavo: es redondeo, no recargo.
      expect((centavosAdelanto - 1n) * 100n).toBeLessThan(centavosPrecio * 30n);
    }
  });

  /*
    NO USA FLOTANTES, y esta prueba lo demuestra por el caso que los delata:
    `150 * 0.3` da 45.00000000000001 en JavaScript.
  */
  it('no arrastra el error de los flotantes', () => {
    expect(adelantoDe('150.00')).toBe('45.00');
    expect(adelantoDe('0.70')).toBe('0.21');
    expect(adelantoDe('70.07')).toBe('21.03');
  });

  it('un precio cero da adelanto cero', () => {
    expect(adelantoDe('0.00')).toBe('0.00');
  });

  /*
    LO QUE LLEGA DE LA API NO SE DA POR BUENO. Un `NaN` propagado se ve en
    pantalla como «Bs NaN», que es peor que no mostrar nada.
  */
  it('devuelve null ante un precio que no es decimal valido', () => {
    for (const malo of ['', '  ', 'abc', '-5.00', '1.234', '1,50', 'NaN', '1e3']) {
      expect(adelantoDe(malo)).toBeNull();
    }
  });

  it('tolera espacios alrededor', () => {
    expect(adelantoDe('  150.00  ')).toBe('45.00');
  });

  it('acepta precios sin parte decimal y con un solo decimal', () => {
    expect(adelantoDe('150')).toBe('45.00');
    expect(adelantoDe('150.5')).toBe('45.15');
  });

  it('el porcentaje declarado es el de RN-06', () => {
    expect(PORCENTAJE_DE_ADELANTO).toBe(30);
  });
});

describe('finDeLaReserva — la franja que se envia', () => {
  /*
    EL BACKEND NO DERIVA EL FIN, LO ACEPTA. Una franja mal calculada se guarda sin
    error, ocupando media hora de mas en la agenda de un profesional.
  */
  it('suma la duracion del tratamiento al inicio', () => {
    expect(finDeLaReserva('2027-04-19T13:00:00.000Z', 30)).toBe(
      '2027-04-19T13:30:00.000Z',
    );
    expect(finDeLaReserva('2027-04-19T13:00:00.000Z', 90)).toBe(
      '2027-04-19T14:30:00.000Z',
    );
  });

  it('cruza la medianoche sin perder el dia', () => {
    expect(finDeLaReserva('2027-04-19T23:45:00.000Z', 30)).toBe(
      '2027-04-20T00:15:00.000Z',
    );
  });

  it('devuelve siempre ISO con zona, que es lo que la columna timestamptz espera', () => {
    expect(finDeLaReserva('2027-04-19T13:00:00.000Z', 30)).toMatch(/Z$/u);
  });
});

describe('minutosRestantesDe y plazoEnPalabras — el reloj de RN-05', () => {
  const AHORA = new Date('2027-04-19T12:00:00.000Z');

  it('cuenta los minutos que faltan', () => {
    expect(minutosRestantesDe('2027-04-19T14:00:00.000Z', AHORA)).toBe(120);
    expect(minutosRestantesDe('2027-04-19T12:30:00.000Z', AHORA)).toBe(30);
  });

  it('es negativo cuando el plazo ya paso', () => {
    expect(minutosRestantesDe('2027-04-19T11:00:00.000Z', AHORA)).toBe(-60);
  });

  /*
    EL CASO QUE EL PACIENTE TIENE QUE ENTENDER SIN PENSAR. «Le quedan 2 h 15 min»
    mueve a actuar; una hora absoluta obliga a restar mentalmente.
  */
  it('dice el plazo en palabras', () => {
    expect(plazoEnPalabras(135)).toBe('Le quedan 2 h 15 min');
    expect(plazoEnPalabras(120)).toBe('Le quedan 2 h');
    expect(plazoEnPalabras(45)).toBe('Le quedan 45 min');
    expect(plazoEnPalabras(1)).toBe('Le quedan 1 min');
  });

  it('un plazo vencido se dice sin ambiguedad', () => {
    expect(plazoEnPalabras(0)).toBe('El plazo ya vencio');
    expect(plazoEnPalabras(-30)).toBe('El plazo ya vencio');
  });
});

describe('fechasOfrecidas — los dias que la pantalla ofrece', () => {
  it('devuelve tantas fechas como se piden, empezando hoy', () => {
    const lunes = new Date(2027, 3, 19, 10, 0, 0);

    expect(fechasOfrecidas(3, lunes)).toEqual([
      '2027-04-19',
      '2027-04-20',
      '2027-04-21',
    ]);
  });

  /*
    EL FALLO DE ZONA HORARIA QUE ESTA FUNCION EXISTE PARA EVITAR.

    Con `toISOString()` en Bolivia (UTC−4), a las 21:00 del lunes la fecha UTC ya
    es martes: la pantalla ofreceria el martes como «hoy» y el paciente perderia
    el hueco de esta noche. Construida con componentes locales, a las 21:00 del
    lunes el primer dia sigue siendo el lunes.
  */
  it('a las 21:00 locales sigue ofreciendo HOY, no mañana', () => {
    const lunesPorLaNoche = new Date(2027, 3, 19, 21, 30, 0);

    expect(fechasOfrecidas(1, lunesPorLaNoche)).toEqual(['2027-04-19']);
  });

  it('cruza fin de mes correctamente', () => {
    const finDeMes = new Date(2027, 3, 29, 10, 0, 0);

    expect(fechasOfrecidas(4, finDeMes)).toEqual([
      '2027-04-29',
      '2027-04-30',
      '2027-05-01',
      '2027-05-02',
    ]);
  });

  it('cruza fin de año correctamente', () => {
    const nocheVieja = new Date(2027, 11, 31, 10, 0, 0);

    expect(fechasOfrecidas(2, nocheVieja)).toEqual([
      '2027-12-31',
      '2028-01-01',
    ]);
  });

  it('respeta el año bisiesto', () => {
    const febrero = new Date(2028, 1, 28, 10, 0, 0);

    expect(fechasOfrecidas(2, febrero)).toEqual(['2028-02-28', '2028-02-29']);
  });
});

describe('MOTIVO_EN_PALABRAS — por que no hay huecos', () => {
  /*
    LOS CINCO MOTIVOS DEL BACKEND TIENEN TEXTO. Si faltara uno, el paciente veria
    el dia vacio sin explicacion, y cada motivo lleva a una accion distinta:
    insistir mañana, probar otro profesional o llamar.
  */
  it('cubre los cinco motivos que el backend puede devolver', () => {
    for (const motivo of [
      'FUERA_DE_JORNADA',
      'CERRADO_POR_EXCEPCION',
      'AGENDA_COMPLETA',
      'ANTICIPACION_INSUFICIENTE',
      'DURACION_NO_CABE',
    ]) {
      expect(MOTIVO_EN_PALABRAS[motivo]).toBeDefined();
      expect(MOTIVO_EN_PALABRAS[motivo].length).toBeGreaterThan(10);
    }
  });

  it('el motivo de anticipacion nombra las 2 horas de RN-03', () => {
    expect(MOTIVO_EN_PALABRAS.ANTICIPACION_INSUFICIENTE).toContain('2 horas');
    expect(ANTICIPACION_MINIMA_MINUTOS).toBe(120);
  });
});
