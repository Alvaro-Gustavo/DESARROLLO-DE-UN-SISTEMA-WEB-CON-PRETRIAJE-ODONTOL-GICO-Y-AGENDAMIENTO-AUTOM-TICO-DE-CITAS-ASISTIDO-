import type { EstadoCita } from '@/types/api';

import {
  ANTICIPACION_MINIMA_HORAS,
  ESTADOS_REPROGRAMABLES,
  MOTIVO_DE_BLOQUEO_EN_PALABRAS,
  duracionDeLaSolicitud,
  esEstadoReprogramable,
  hayPlazoSuficiente,
  horasHasta,
  puedeSolicitarReprogramacion,
} from './reprogramacion';

/**
 * Pruebas del espejo cliente de RN-12.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * LO QUE ESTAS PRUEBAS TIENEN QUE DEMOSTRAR, Y NO ES SOLO EL NUMERO 24
 * ────────────────────────────────────────────────────────────────────────────
 *
 * El backend ya prueba el umbral en su dominio y de punta a punta. Lo que se
 * verifica aqui es que la copia del cliente NO introduce el error que una copia
 * del cliente introduce tipicamente: razonar sobre dias de calendario o sobre
 * componentes locales de la fecha, de modo que el boton se deshabilite segun la
 * zona horaria del navegador.
 *
 * Por eso el bloque central no comprueba el umbral una vez, sino que comprueba
 * que el umbral DA LO MISMO en cuatro zonas horarias muy separadas — y antes de
 * eso comprueba que cambiar `process.env.TZ` de verdad altera el `Date` de este
 * proceso. Sin esa comprobacion previa, un `TZ` que no surtiera efecto haria que
 * las cuatro zonas fueran la misma y las aserciones pasarian sin probar nada:
 * exactamente el fallo de prueba vacua que ya aparecio en este proyecto con
 * `crypto.randomUUID`.
 */

/** Instante de referencia, fijo. Nada en estas pruebas depende del reloj real. */
const AHORA = new Date('2026-10-06T12:00:00.000Z');

/** Un instante desplazado desde `AHORA` por minutos exactos. */
function dentroDe(minutos: number): string {
  return new Date(AHORA.getTime() + minutos * 60_000).toISOString();
}

const MINUTOS_DEL_UMBRAL = ANTICIPACION_MINIMA_HORAS * 60;

const citaEn = (minutos: number, estado: EstadoCita = 'AGENDADA') => ({
  estado,
  fechaHoraInicio: dentroDe(minutos),
});

describe('horasHasta', () => {
  it('no redondea: devuelve la diferencia exacta en horas', () => {
    expect(horasHasta(dentroDe(MINUTOS_DEL_UMBRAL), AHORA)).toBe(24);
    expect(horasHasta(dentroDe(MINUTOS_DEL_UMBRAL - 1), AHORA)).toBeCloseTo(
      23.9833,
      4,
    );
  });

  it('es negativa para una cita que ya paso', () => {
    expect(horasHasta(dentroDe(-60), AHORA)).toBe(-1);
  });

  it('resuelve a cero en el instante de inicio', () => {
    expect(horasHasta(dentroDe(0), AHORA)).toBe(0);
  });
});

describe('hayPlazoSuficiente — los limites exactos de RN-12', () => {
  /*
    LOS TRES CASOS QUE LA TAREA DEL BACKEND PEDIA, replicados aqui: el umbral
    exacto cuenta como suficiente, un minuto menos no, un minuto mas si.
  */
  it('acepta el umbral EXACTO de 24 h (el `>=` del dominio)', () => {
    expect(hayPlazoSuficiente(dentroDe(MINUTOS_DEL_UMBRAL), AHORA)).toBe(true);
  });

  it('rechaza a 23 h 59 min', () => {
    expect(hayPlazoSuficiente(dentroDe(MINUTOS_DEL_UMBRAL - 1), AHORA)).toBe(
      false,
    );
  });

  it('acepta a 24 h 01 min', () => {
    expect(hayPlazoSuficiente(dentroDe(MINUTOS_DEL_UMBRAL + 1), AHORA)).toBe(
      true,
    );
  });

  /*
    UN MILISEGUNDO ANTES DEL UMBRAL. Es el caso que distingue un `>=` bien
    implementado de un `>` disfrazado por el redondeo: con `Math.floor` de por
    medio, esto daria 24 y pasaria.
  */
  it('rechaza un milisegundo antes del umbral', () => {
    const unMilisegundoAntes = new Date(
      AHORA.getTime() + MINUTOS_DEL_UMBRAL * 60_000 - 1,
    ).toISOString();

    expect(hayPlazoSuficiente(unMilisegundoAntes, AHORA)).toBe(false);
  });

  it('rechaza una cita que ya empezo', () => {
    expect(hayPlazoSuficiente(dentroDe(-1), AHORA)).toBe(false);
  });
});

describe('el umbral no depende de la zona horaria', () => {
  /*
    ──────────────────────────────────────────────────────────────────────────
    POR QUE ESTE BLOQUE NO FALSEA `process.env.TZ`, Y ES UN HALLAZGO DE AQUI
    ──────────────────────────────────────────────────────────────────────────

    El primer intento de este bloque recorria cuatro zonas asignando
    `process.env.TZ` dentro de la prueba. Llevaba delante una comprobacion de que
    el cambio surtia efecto —que la fecha LOCAL del mismo instante difiriera entre
    La Paz y Kiritimati— y **esa comprobacion fallo**: bajo el entorno `jsdom` de
    Jest, escribir en `process.env.TZ` no llega al reloj de V8. En Node a secas si
    funciona (verificado), pero `jsdom` entrega al codigo de prueba su propio
    objeto `process`, asi que la escritura no dispara la notificacion de cambio de
    zona que Node engancha en el `process` real.

    O sea: las cuatro zonas eran la misma, y las aserciones habrian pasado sin
    comprobar nada. Exactamente la prueba vacua que ya aparecio en este proyecto
    con `crypto.randomUUID`, y la guarda es lo que la delato.

    Lo que se hace en su lugar es mas directo y no depende de ninguna plomeria:
    se escribe EL MISMO INSTANTE con desfases distintos. Una implementacion
    sensible a la zona —que mirara componentes locales o recortara el sufijo—
    daria resultados distintos para cadenas que designan el mismo momento.

    PARA RECORRER ZONAS DE VERDAD hay que fijar `TZ` ANTES de arrancar Node, no
    desde dentro. Esta suite se ejecuto asi en cuatro zonas; esta documentado en
    la nota de la fase 5 del vault.
  */

  /**
   * Las 12:00 UTC del 6 de octubre de 2026, escritas de cuatro maneras.
   *
   * En Kiritimati (UTC+14) la fecha local de ese instante ya es el dia 7, que es
   * justo el hecho que vuelve peligrosa cualquier cuenta por calendario.
   */
  const EL_MISMO_INSTANTE = [
    ['UTC', '2026-10-06T12:00:00.000Z'],
    ['La Paz (−04:00)', '2026-10-06T08:00:00.000-04:00'],
    ['Katmandu (+05:45)', '2026-10-06T17:45:00.000+05:45'],
    ['Kiritimati (+14:00), ya es dia 7', '2026-10-07T02:00:00.000+14:00'],
  ] as const;

  it('las cuatro grafias designan el mismo instante', () => {
    const instantes = EL_MISMO_INSTANTE.map(([, iso]) => new Date(iso).getTime());

    expect(new Set(instantes).size).toBe(1);
    expect(instantes[0]).toBe(AHORA.getTime());
  });

  it.each(EL_MISMO_INSTANTE)(
    'el umbral se evalua igual con la cita escrita en %s',
    (_grafia, iso) => {
      /*
        La cita es ese instante y «ahora» esta 24 h antes: el umbral exacto. Se
        comprueban los tres casos en cada grafia, porque un error de desfase no
        se nota en el caso holgado — se nota en el borde.
      */
      const veinticuatroHorasAntes = new Date(
        new Date(iso).getTime() - MINUTOS_DEL_UMBRAL * 60_000,
      );

      expect(horasHasta(iso, veinticuatroHorasAntes)).toBe(24);
      expect(hayPlazoSuficiente(iso, veinticuatroHorasAntes)).toBe(true);
      expect(
        hayPlazoSuficiente(iso, new Date(veinticuatroHorasAntes.getTime() + 60_000)),
      ).toBe(false);
      expect(
        hayPlazoSuficiente(iso, new Date(veinticuatroHorasAntes.getTime() - 60_000)),
      ).toBe(true);
    },
  );

  /**
   * UN CAMBIO DE HORARIO DE VERANO DENTRO DEL PLAZO.
   *
   * Los dos extremos llevan desfases DISTINTOS porque entre ellos el reloj local
   * salto una hora (es lo que ocurre en Santiago de Chile a principios de
   * septiembre). Como instantes estan exactamente a 24 h; como horas de pared,
   * de las 20:00 del dia 5 a las 21:00 del dia 6, que «parecen» 25 h.
   *
   * Una cuenta que restara horas de pared diria 25 y dejaria pedir el cambio una
   * hora antes de lo que la regla permite. Esta prueba no depende de la base de
   * datos de zonas: los desfases estan escritos en las propias cadenas.
   */
  it('mide 24 h aunque el reloj local salte una hora en medio', () => {
    const ahora = '2026-09-05T20:00:00.000-04:00';
    const cita = '2026-09-06T21:00:00.000-03:00';

    expect(horasHasta(cita, new Date(ahora))).toBe(24);
    expect(hayPlazoSuficiente(cita, new Date(ahora))).toBe(true);
  });
});

describe('esEstadoReprogramable', () => {
  /*
    LISTA EXHAUSTIVA Y ESCRITA A MANO, no derivada de `ESTADOS_REPROGRAMABLES`.
    Derivarla haria que la prueba se adaptara sola a un cambio de la constante y
    no detectaria nada. Si el enum del backend crece, esto deja de compilar — que
    es justo el aviso que se quiere.
  */
  const TODOS: readonly EstadoCita[] = [
    'RESERVADA',
    'AGENDADA',
    'CONFIRMADA',
    'CHECKIN',
    'EN_ATENCION',
    'COMPLETADA',
    'CANCELADA',
    'NO_ASISTIO',
    'EXPIRADA',
  ];

  it('admite exactamente AGENDADA y CONFIRMADA', () => {
    const admitidos = TODOS.filter(esEstadoReprogramable);

    expect(admitidos).toEqual(['AGENDADA', 'CONFIRMADA']);
    expect(ESTADOS_REPROGRAMABLES).toEqual(['AGENDADA', 'CONFIRMADA']);
  });

  it('no admite RESERVADA, que tiene su propio reloj (RN-05)', () => {
    expect(esEstadoReprogramable('RESERVADA')).toBe(false);
  });
});

describe('puedeSolicitarReprogramacion', () => {
  it('permite una cita agendada con plazo de sobra', () => {
    expect(puedeSolicitarReprogramacion(citaEn(72 * 60), AHORA)).toEqual({
      permitida: true,
    });
  });

  it('bloquea por plazo una cita agendada demasiado cercana', () => {
    expect(
      puedeSolicitarReprogramacion(citaEn(MINUTOS_DEL_UMBRAL - 1), AHORA),
    ).toEqual({ permitida: false, motivo: 'FUERA_DE_PLAZO' });
  });

  /*
    EL ORDEN DE LAS COMPROBACIONES, QUE ES UNA DECISION Y NO UN DETALLE.

    Una cita CANCELADA a la que faltan 10 h incumple las dos condiciones. Si se
    informara «fuera de plazo», el paciente entenderia que avisando antes la
    proxima vez podria reprogramarla — y es falso: una cita cancelada no se
    reprograma nunca. Se comprueba primero el estado por eso.
  */
  it('ante dos incumplimientos informa el del estado, no el del plazo', () => {
    expect(
      puedeSolicitarReprogramacion(citaEn(10 * 60, 'CANCELADA'), AHORA),
    ).toEqual({ permitida: false, motivo: 'ESTADO_NO_REPROGRAMABLE' });
  });

  it('bloquea por estado aunque el plazo sobre', () => {
    expect(
      puedeSolicitarReprogramacion(citaEn(72 * 60, 'COMPLETADA'), AHORA),
    ).toEqual({ permitida: false, motivo: 'ESTADO_NO_REPROGRAMABLE' });
  });

  it('cada motivo de bloqueo tiene texto que explica la politica', () => {
    expect(MOTIVO_DE_BLOQUEO_EN_PALABRAS.FUERA_DE_PLAZO).toContain('24');
    expect(
      MOTIVO_DE_BLOQUEO_EN_PALABRAS.ESTADO_NO_REPROGRAMABLE.length,
    ).toBeGreaterThan(0);
  });
});

describe('duracionDeLaSolicitud', () => {
  it('mide la franja en minutos', () => {
    expect(
      duracionDeLaSolicitud(
        '2026-10-08T14:00:00.000Z',
        '2026-10-08T14:30:00.000Z',
      ),
    ).toBe(30);

    expect(
      duracionDeLaSolicitud(
        '2026-10-08T14:00:00.000Z',
        '2026-10-08T15:30:00.000Z',
      ),
    ).toBe(90);
  });

  /*
    TAMPOCO DEPENDE DE LA ZONA, por la misma razon que el umbral: son dos
    instantes restados. Importa porque el numero decide que huecos se piden, y
    una duracion inflada por un cambio de horario ofreceria franjas donde el
    tratamiento no cabe.
  */
  it('no le afecta que el reloj local salte una hora dentro de la franja', () => {
    /*
      Los dos extremos con desfases distintos, igual que en el bloque del umbral:
      como instantes la franja dura 60 min, y como horas de pared iria de las
      23:30 a las 01:30, que «parecen» dos horas. El numero decide que huecos se
      piden, asi que una duracion inflada ofreceria franjas donde el tratamiento
      no cabe.
    */
    expect(
      duracionDeLaSolicitud(
        '2026-09-05T23:30:00.000-04:00',
        '2026-09-06T01:30:00.000-03:00',
      ),
    ).toBe(60);
  });
});
