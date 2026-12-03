import {
  HORAS_DE_LA_REJILLA,
  aHHMM,
  aMinutos,
  formatearDuracion,
  minutosSemanales,
  validarJornada,
  type BandaEditable,
} from './jornada';

/*
  La regla mas facil de romper de la pantalla de jornada es la del solapamiento, y
  es tambien la que el usuario no puede diagnosticar por su cuenta: el backend la
  rechaza con un 409 cuyo detalle `AllExceptionsFilter` sustituye por un texto
  generico. De ahi que esta validacion exista y de ahi que este probada.
*/

const banda = (
  dia: BandaEditable['dia'],
  horaInicio: string,
  horaFin: string,
): BandaEditable => ({ dia, horaInicio, horaFin });

describe('aMinutos', () => {
  it('convierte una hora de la rejilla', () => {
    expect(aMinutos('09:00')).toBe(540);
    expect(aMinutos('12:30')).toBe(750);
  });

  it('admite 24:00 como cierre', () => {
    expect(aMinutos('24:00')).toBe(1440);
  });

  it('admite una sola cifra en la hora', () => {
    expect(aMinutos('9:30')).toBe(570);
  });

  /*
    LA TRAMPA DE LOS MINUTOS IMPOSIBLES.

    Sin el control explicito de `minutos > 59`, `09:75` se convertiria en 615 —las
    10:15— y el formulario aceptaria silenciosamente una hora que el usuario nunca
    escribio. El sintoma seria una jornada desplazada un cuarto de hora.
  */
  it('rechaza un valor de minutos imposible en vez de normalizarlo', () => {
    expect(aMinutos('09:75')).toBeNull();
  });

  it('rechaza lo que pasa de 24:00', () => {
    expect(aMinutos('25:00')).toBeNull();
  });

  it('devuelve null mientras la hora esta incompleta, sin lanzar', () => {
    expect(aMinutos('')).toBeNull();
    expect(aMinutos('09')).toBeNull();
    expect(aMinutos('09:')).toBeNull();
  });

  it('tolera espacios alrededor', () => {
    expect(aMinutos('  09:00  ')).toBe(540);
  });
});

describe('aHHMM', () => {
  it('rellena con ceros a la izquierda', () => {
    expect(aHHMM(540)).toBe('09:00');
    expect(aHHMM(0)).toBe('00:00');
    expect(aHHMM(1440)).toBe('24:00');
  });

  it('es la inversa de aMinutos para toda la rejilla', () => {
    for (const hora of HORAS_DE_LA_REJILLA) {
      expect(aHHMM(aMinutos(hora) as number)).toBe(hora);
    }
  });
});

describe('HORAS_DE_LA_REJILLA', () => {
  it('va de 00:00 a 24:00 de 30 en 30: 49 valores', () => {
    expect(HORAS_DE_LA_REJILLA).toHaveLength(49);
    expect(HORAS_DE_LA_REJILLA[0]).toBe('00:00');
    expect(HORAS_DE_LA_REJILLA[48]).toBe('24:00');
  });

  it('solo contiene :00 y :30 (RN-01)', () => {
    expect(HORAS_DE_LA_REJILLA.every((h) => /:(00|30)$/u.test(h))).toBe(true);
  });
});

describe('validarJornada', () => {
  it('acepta la jornada tipica de RN-02', () => {
    const bandas = (['LUNES', 'MARTES', 'MIERCOLES', 'JUEVES', 'VIERNES'] as const).flatMap(
      (dia) => [banda(dia, '09:00', '12:00'), banda(dia, '13:00', '20:00')],
    );

    expect(validarJornada(bandas)).toEqual([]);
  });

  it('acepta una jornada vacia: no atender es valido', () => {
    expect(validarJornada([])).toEqual([]);
  });

  /*
    CONTIGUO NO ES SOLAPADO.

    Es la consecuencia de la semantica semiabierta del motor, y sin ella no se
    podria declarar un descanso partiendo el dia en dos tramos.
  */
  it('dos tramos contiguos no se solapan', () => {
    expect(
      validarJornada([
        banda('LUNES', '09:00', '12:00'),
        banda('LUNES', '12:00', '20:00'),
      ]),
    ).toEqual([]);
  });

  it('detecta dos tramos cruzados del mismo dia y senala el segundo', () => {
    const errores = validarJornada([
      banda('LUNES', '09:00', '13:00'),
      banda('LUNES', '12:00', '20:00'),
    ]);

    expect(errores).toHaveLength(1);
    expect(errores[0].indice).toBe(1);
    expect(errores[0].mensaje).toContain('09:00-13:00');
  });

  it('un tramo identico repetido se detecta como cruce', () => {
    const errores = validarJornada([
      banda('LUNES', '09:00', '12:00'),
      banda('LUNES', '09:00', '12:00'),
    ]);

    expect(errores).toHaveLength(1);
  });

  it('el mismo horario en dias distintos no se cruza', () => {
    expect(
      validarJornada([
        banda('LUNES', '09:00', '12:00'),
        banda('MARTES', '09:00', '12:00'),
      ]),
    ).toEqual([]);
  });

  it('rechaza una hora fuera de la rejilla', () => {
    const errores = validarJornada([banda('LUNES', '09:15', '12:00')]);

    expect(errores).toHaveLength(1);
    expect(errores[0].mensaje).toContain('rejilla');
  });

  it('rechaza un tramo que termina antes de empezar', () => {
    const errores = validarJornada([banda('LUNES', '12:00', '09:00')]);

    expect(errores).toHaveLength(1);
    expect(errores[0].mensaje).toContain('posterior');
  });

  it('rechaza un tramo de duracion cero', () => {
    const errores = validarJornada([banda('LUNES', '09:00', '09:00')]);

    expect(errores).toHaveLength(1);
  });

  it('rechaza un tramo que empieza a las 24:00', () => {
    const errores = validarJornada([banda('LUNES', '24:00', '24:00')]);

    expect(errores).toHaveLength(1);
    expect(errores[0].mensaje).toContain('24:00');
  });

  it('rechaza una hora mal formada', () => {
    const errores = validarJornada([banda('LUNES', 'manana', '12:00')]);

    expect(errores).toHaveLength(1);
    expect(errores[0].mensaje).toContain('HH:MM');
  });

  /*
    TODOS LOS ERRORES, NO EL PRIMERO.

    Quien configura su semana quiere corregirla de una vez. Devolver solo el
    primero obligaria a un envio por cada fallo.
  */
  it('devuelve un error por cada banda problematica', () => {
    const errores = validarJornada([
      banda('LUNES', '09:15', '12:00'),
      banda('MARTES', '12:00', '09:00'),
      banda('MIERCOLES', '09:00', '12:00'),
    ]);

    expect(errores).toHaveLength(2);
    expect(errores.map((e) => e.indice).sort()).toEqual([0, 1]);
  });

  it('no busca cruces contra una banda que ya es invalida', () => {
    const errores = validarJornada([
      banda('LUNES', '09:15', '20:00'),
      banda('LUNES', '10:00', '11:00'),
    ]);

    // Solo el error de rejilla de la primera: comparar con ella no diria nada util.
    expect(errores).toHaveLength(1);
    expect(errores[0].indice).toBe(0);
  });
});

describe('minutosSemanales', () => {
  it('suma la jornada tipica: 50 h semanales', () => {
    const bandas = (['LUNES', 'MARTES', 'MIERCOLES', 'JUEVES', 'VIERNES'] as const).flatMap(
      (dia) => [banda(dia, '09:00', '12:00'), banda(dia, '13:00', '20:00')],
    );

    expect(minutosSemanales(bandas)).toBe(3000);
  });

  it('ignora las bandas invalidas en vez de contarlas en negativo', () => {
    expect(
      minutosSemanales([
        banda('LUNES', '09:00', '12:00'),
        banda('LUNES', '20:00', '09:00'),
        banda('LUNES', 'nada', 'nada'),
      ]),
    ).toBe(180);
  });

  it('una jornada vacia suma cero', () => {
    expect(minutosSemanales([])).toBe(0);
  });
});

describe('formatearDuracion', () => {
  it('da horas y minutos', () => {
    expect(formatearDuracion(540)).toBe('9 h 00 min');
    expect(formatearDuracion(3000)).toBe('50 h 00 min');
    expect(formatearDuracion(90)).toBe('1 h 30 min');
    expect(formatearDuracion(0)).toBe('0 h 00 min');
  });
});
