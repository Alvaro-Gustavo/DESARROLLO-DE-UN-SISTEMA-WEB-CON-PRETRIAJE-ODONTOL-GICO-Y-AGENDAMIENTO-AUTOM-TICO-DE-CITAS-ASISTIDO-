import { EstadoSolicitudReprogramacion } from '@prisma/client';

import { ValorInvalidoError } from '../../../shared/domain/errors/domain.error';
import { EstadoCita } from '../../citas/domain/value-objects/estado-cita.vo';
import {
  EstadoSolicitud,
  SolicitudDeReprogramacion,
} from './entities/solicitud-de-reprogramacion.entity';
import { MotivoDeReprogramacion } from './value-objects/motivo-de-reprogramacion.vo';
import {
  ESTADOS_REPROGRAMABLES,
  MotivoDeRechazo,
  PoliticaDeReprogramacion,
} from './value-objects/politica-de-reprogramacion';

/*
  DOMINIO DEL TRAMITE DE REPROGRAMACION (RN-12, RN-13).

  El bloque que importa es el primero: el umbral de las 24 h. Es una regla que se
  cumple o no por un milisegundo, y la clase de regla que se rompe al refactorizar
  sin que nada se queje — porque un `>` en lugar de un `>=` sigue compilando y
  sigue pareciendo correcto.
*/

const HORA = 3_600_000;
const MINUTO = 60_000;

/** Instante fijo de referencia. Sin componente local: es un instante. */
const AHORA = new Date('2026-10-06T18:00:00.000Z');

/** Una cita que empieza dentro de `ms` milisegundos. */
const citaEn = (ms: number, extra: Partial<{ estado: EstadoCita; veces: number }> = {}) => ({
  estado: extra.estado ?? EstadoCita.AGENDADA,
  inicio: new Date(AHORA.getTime() + ms),
  vecesReprogramada: extra.veces ?? 0,
});

const motivoValido = () => MotivoDeReprogramacion.crear('Viaje de trabajo');

// ---------------------------------------------------------------------------
describe('PoliticaDeReprogramacion — el umbral de las 24 h', () => {
  /*
    EL BORDE EXACTO ESTA PERMITIDO. La regla habla de «menos de 24 h», y 24 h no
    es menos de 24 h. Esta prueba y la siguiente son las dos mitades del mismo
    borde: juntas obligan a que la comparacion sea `>=` y no `>`.
  */
  it('acepta una cita que empieza a EXACTAMENTE 24 h', () => {
    expect(PoliticaDeReprogramacion.evaluar(citaEn(24 * HORA), AHORA)).toEqual({
      permitida: true,
    });
  });

  it('rechaza un milisegundo por debajo del borde', () => {
    expect(
      PoliticaDeReprogramacion.evaluar(citaEn(24 * HORA - 1), AHORA),
    ).toEqual({
      permitida: false,
      motivo: MotivoDeRechazo.FUERA_DE_PLAZO,
    });
  });

  it('acepta un milisegundo por encima del borde', () => {
    expect(
      PoliticaDeReprogramacion.evaluar(citaEn(24 * HORA + 1), AHORA).permitida,
    ).toBe(true);
  });

  it('rechaza a las 23 h 59 min', () => {
    expect(
      PoliticaDeReprogramacion.evaluar(
        citaEn(23 * HORA + 59 * MINUTO),
        AHORA,
      ),
    ).toEqual({
      permitida: false,
      motivo: MotivoDeRechazo.FUERA_DE_PLAZO,
    });
  });

  it('acepta a las 24 h 01 min', () => {
    expect(
      PoliticaDeReprogramacion.evaluar(citaEn(24 * HORA + MINUTO), AHORA)
        .permitida,
    ).toBe(true);
  });

  /*
    UNA CITA YA PASADA CAE POR EL MISMO `>=`, sin comprobacion aparte. Se fija
    aqui para que nadie anada un `if (inicio < ahora)`: seria una segunda forma de
    decidir lo mismo, con la posibilidad de que las dos discrepen justo en el
    borde.
  */
  it.each([
    ['empezo hace un milisegundo', -1],
    ['empezo hace una hora', -HORA],
    ['empezo hace un mes', -30 * 24 * HORA],
  ])('rechaza una cita que %s', (_caso, offset) => {
    expect(
      PoliticaDeReprogramacion.evaluar(citaEn(offset), AHORA).permitida,
    ).toBe(false);
  });

  it('el instante exacto de inicio deja 0 h y se rechaza', () => {
    expect(PoliticaDeReprogramacion.evaluar(citaEn(0), AHORA)).toEqual({
      permitida: false,
      motivo: MotivoDeRechazo.FUERA_DE_PLAZO,
    });
  });

  it('la constante es 24, como la presupone RN-14', () => {
    expect(PoliticaDeReprogramacion.ANTICIPACION_MINIMA_HORAS).toBe(24);
  });
});

// ---------------------------------------------------------------------------
describe('PoliticaDeReprogramacion — el umbral no depende de la zona horaria', () => {
  /*
    ESTE BLOQUE ES LA RESPUESTA A «SIN ARRASTRAR ERRORES DE ZONA HORARIA», y lo
    que prueba no es que se tenga cuidado: prueba que la zona NO PARTICIPA.

    El calculo resta dos instantes. Un instante no tiene zona —`Date` guarda
    milisegundos desde la epoca— asi que cambiar `TZ` no puede alterar el
    resultado. Si alguien reescribiera esto convirtiendo a fecha de calendario
    (`getHours`, `toLocaleDateString`, el VO `FechaLocal`), estas pruebas se
    pondrian rojas en al menos una de las zonas.

    Se eligen tres con desplazamientos distintos y una con minutos no enteros
    —Katmandu, UTC+05:45— porque un error de conversion con offset de media hora
    o de tres cuartos sobrevive a las pruebas hechas solo con UTC y Europa.
  */
  const ZONAS = ['UTC', 'America/La_Paz', 'Asia/Kathmandu', 'Pacific/Kiritimati'];

  const original = process.env.TZ;

  afterAll(() => {
    process.env.TZ = original;
  });

  it.each(ZONAS)('en %s, el borde de 24 h cae igual', (zona) => {
    process.env.TZ = zona;

    expect(
      PoliticaDeReprogramacion.evaluar(citaEn(24 * HORA), AHORA).permitida,
    ).toBe(true);
    expect(
      PoliticaDeReprogramacion.evaluar(citaEn(24 * HORA - 1), AHORA).permitida,
    ).toBe(false);
  });

  it.each(ZONAS)('en %s, las horas restantes son el mismo numero', (zona) => {
    process.env.TZ = zona;

    expect(
      PoliticaDeReprogramacion.horasHasta(
        new Date(AHORA.getTime() + 36 * HORA),
        AHORA,
      ),
    ).toBe(36);
  });

  /*
    EL CRUCE DE MEDIANOCHE ES EL CASO QUE DELATARIA UNA IMPLEMENTACION POR
    CALENDARIO. «Ahora» son las 18:00 UTC del dia 6 y la cita empieza a las 20:00
    UTC del dia 7: faltan 26 h, asi que se permite. Pero si la regla se hubiera
    escrito como «el dia de la cita tiene que ser al menos un dia despues de hoy»,
    el veredicto cambiaria segun la zona en la que se evaluara — en Kiritimati
    (UTC+14) «hoy» ya seria el dia 7.
  */
  it.each(ZONAS)('en %s, una cita a 26 h cruzando medianoche se permite', (zona) => {
    process.env.TZ = zona;

    const cita = {
      estado: EstadoCita.AGENDADA,
      inicio: new Date('2026-10-07T20:00:00.000Z'),
      vecesReprogramada: 0,
    };

    expect(PoliticaDeReprogramacion.evaluar(cita, AHORA).permitida).toBe(true);
  });

  /*
    Y EL CASO INVERSO, que es el que importa de verdad: 23 h cruzando medianoche
    se RECHAZA, aunque «sea otro dia». Una regla por calendario lo habria
    aceptado, y el paciente habria movido una cita con 23 h de aviso.
  */
  it.each(ZONAS)('en %s, una cita a 23 h cruzando medianoche se rechaza', (zona) => {
    process.env.TZ = zona;

    const cita = {
      estado: EstadoCita.AGENDADA,
      inicio: new Date('2026-10-07T17:00:00.000Z'),
      vecesReprogramada: 0,
    };

    expect(PoliticaDeReprogramacion.evaluar(cita, AHORA)).toEqual({
      permitida: false,
      motivo: MotivoDeRechazo.FUERA_DE_PLAZO,
    });
  });

  /*
    EL CAMBIO DE HORARIO DE VERANO tampoco afecta, por la misma razon. Se usa un
    salto real: en 2026 Europa atrasa el reloj el 25 de octubre. Entre el 24 a las
    23:00 UTC y el 26 a las 00:00 UTC hay 25 h de reloj de pared en Madrid pero
    siguen siendo 25 h de instante; la regla cuenta instantes.
  */
  it('un cambio de horario de verano no altera el calculo', () => {
    process.env.TZ = 'Europe/Madrid';

    const antesDelCambio = new Date('2026-10-24T23:00:00.000Z');
    const despues = new Date('2026-10-26T00:00:00.000Z');

    expect(PoliticaDeReprogramacion.horasHasta(despues, antesDelCambio)).toBe(25);
    expect(
      PoliticaDeReprogramacion.hayPlazoSuficiente(despues, antesDelCambio),
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('PoliticaDeReprogramacion — los estados', () => {
  it.each([EstadoCita.AGENDADA, EstadoCita.CONFIRMADA])(
    '%s admite el tramite',
    (estado) => {
      expect(
        PoliticaDeReprogramacion.evaluar(
          citaEn(48 * HORA, { estado }),
          AHORA,
        ).permitida,
      ).toBe(true);
    },
  );

  /*
    RESERVADA NO, y es el estado que mas conviene fijar. Una retencion sin pagar
    tiene su propio reloj (RN-05); admitir el tramite daria una via para alargarla
    indefinidamente sin pagar, que es justo lo que el barrido existe para impedir.
  */
  it.each([
    EstadoCita.RESERVADA,
    EstadoCita.CHECKIN,
    EstadoCita.EN_ATENCION,
    EstadoCita.COMPLETADA,
    EstadoCita.CANCELADA,
    EstadoCita.NO_ASISTIO,
    EstadoCita.EXPIRADA,
  ])('%s no admite el tramite', (estado) => {
    expect(
      PoliticaDeReprogramacion.evaluar(citaEn(48 * HORA, { estado }), AHORA),
    ).toEqual({
      permitida: false,
      motivo: MotivoDeRechazo.ESTADO_NO_REPROGRAMABLE,
    });
  });

  /*
    RN-14 TODAVIA NO SE EJERCE POR AQUI. La inasistencia da derecho a una
    reprogramacion como excepcion al plazo, pero depende de contadores que no
    existen (RN-08, RN-09). Mientras falten, se falla CERRADO — y esta prueba
    documenta la decision en vez de dejarla como un hueco silencioso.
  */
  it('NO_ASISTIO se rechaza hoy: RN-14 no esta implementada (se falla cerrado)', () => {
    expect(
      PoliticaDeReprogramacion.evaluar(
        citaEn(48 * HORA, { estado: EstadoCita.NO_ASISTIO }),
        AHORA,
      ).permitida,
    ).toBe(false);
  });

  it('la lista de estados reprogramables tiene exactamente dos', () => {
    expect([...ESTADOS_REPROGRAMABLES].sort()).toEqual(
      [EstadoCita.AGENDADA, EstadoCita.CONFIRMADA].sort(),
    );
  });
});

// ---------------------------------------------------------------------------
describe('PoliticaDeReprogramacion — RN-13: el limite de dos', () => {
  it.each([0, 1])('con %i reprogramaciones previas se permite', (veces) => {
    expect(
      PoliticaDeReprogramacion.evaluar(
        citaEn(48 * HORA, { veces }),
        AHORA,
      ).permitida,
    ).toBe(true);
  });

  it('con 2 se rechaza: es el tope', () => {
    expect(
      PoliticaDeReprogramacion.evaluar(citaEn(48 * HORA, { veces: 2 }), AHORA),
    ).toEqual({
      permitida: false,
      motivo: MotivoDeRechazo.LIMITE_ALCANZADO,
    });
  });

  /*
    EL TOPE COINCIDE CON `chk_limite_reprogramaciones`, que es la garantia real. Si
    alguien subiera esta constante sin tocar el CHECK, la aplicacion aceptaria una
    tercera reprogramacion y el motor la rechazaria con un 500 — un fallo mucho
    peor que el 403 que esta regla produce.
  */
  it('el tope es 2, el mismo del CHECK de la tabla', () => {
    expect(PoliticaDeReprogramacion.MAXIMO_REPROGRAMACIONES).toBe(2);
  });

  /*
    EL ORDEN DE PRECEDENCIA, que no es arbitrario: del hecho mas estable al menos
    estable. Una cita CANCELADA que ademas esta fuera de plazo informa de que esta
    cancelada, porque decirle «faltan menos de 24 h» a quien tiene una cita que ya
    no existe le haria llamar al consultorio a pedir algo imposible.
  */
  it('el estado se informa antes que el limite y antes que el plazo', () => {
    expect(
      PoliticaDeReprogramacion.evaluar(
        citaEn(HORA, { estado: EstadoCita.CANCELADA, veces: 2 }),
        AHORA,
      ),
    ).toEqual({
      permitida: false,
      motivo: MotivoDeRechazo.ESTADO_NO_REPROGRAMABLE,
    });
  });

  it('el limite se informa antes que el plazo', () => {
    expect(
      PoliticaDeReprogramacion.evaluar(citaEn(HORA, { veces: 2 }), AHORA),
    ).toEqual({
      permitida: false,
      motivo: MotivoDeRechazo.LIMITE_ALCANZADO,
    });
  });
});

// ---------------------------------------------------------------------------
describe('MotivoDeReprogramacion', () => {
  it('acepta un motivo normal y lo recorta', () => {
    expect(MotivoDeReprogramacion.crear('  Viaje  ').valor).toBe('Viaje');
  });

  it.each([
    ['vacio', ''],
    ['solo espacios', '     '],
    ['solo tabuladores y saltos', '\t\n '],
  ])('rechaza un motivo %s', (_caso, crudo) => {
    expect(() => MotivoDeReprogramacion.crear(crudo)).toThrow(ValorInvalidoError);
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['un numero', 42],
    ['un objeto', { motivo: 'x' }],
  ])('rechaza %s', (_caso, crudo) => {
    expect(() => MotivoDeReprogramacion.crear(crudo)).toThrow(ValorInvalidoError);
  });

  /*
    EL LIMITE ES EL DE LA COLUMNA, VARCHAR(500). Validarlo aqui convierte un error
    22001 del motor —que sale como 500— en un rechazo con un mensaje que dice
    cuanto sobra.
  */
  it('acepta exactamente 500 caracteres', () => {
    const justo = 'a'.repeat(500);

    expect(MotivoDeReprogramacion.crear(justo).valor.length).toBe(500);
  });

  it('rechaza 501 y dice cuanto recortar', () => {
    expect(() => MotivoDeReprogramacion.crear('a'.repeat(537))).toThrow(/37/u);
  });

  it('mide sobre el texto recortado: 500 mas espacios cabe', () => {
    const conEspacios = `${'a'.repeat(500)}      `;

    expect(MotivoDeReprogramacion.crear(conEspacios).valor.length).toBe(500);
  });

  it('el tope coincide con la columna', () => {
    expect(MotivoDeReprogramacion.LONGITUD_MAXIMA).toBe(500);
  });
});

// ---------------------------------------------------------------------------
describe('SolicitudDeReprogramacion — los CHECK replicados', () => {
  const UUID_A = '6f1a0f3e-0000-4000-8000-000000000001';
  const UUID_B = '6f1a0f3e-0000-4000-8000-000000000002';
  const UUID_C = '6f1a0f3e-0000-4000-8000-000000000003';

  const base = {
    id: UUID_A,
    citaId: UUID_B,
    solicitadoPor: UUID_C,
    motivo: motivoValido(),
    estado: EstadoSolicitud.PENDIENTE,
    creadoEn: AHORA,
  };

  it('crea una solicitud pendiente valida', () => {
    const solicitud = SolicitudDeReprogramacion.crear(base);

    expect(solicitud.estaPendiente).toBe(true);
    expect(solicitud.citaNuevaId).toBeUndefined();
  });

  /*
    `chk_resolucion_coherente` EN LAS DOS DIRECCIONES. La implicacion es doble en
    la tabla y tiene que serlo aqui: una resuelta necesita rastro, y una pendiente
    no puede tenerlo. Probar solo un sentido dejaria pasar la fila que dice
    «pendiente» con fecha de resolucion puesta.
  */
  it('una resuelta sin rastro de resolucion se rechaza', () => {
    expect(() =>
      SolicitudDeReprogramacion.crear({
        ...base,
        estado: EstadoSolicitud.RECHAZADA,
      }),
    ).toThrow(ValorInvalidoError);
  });

  it('una pendiente con rastro de resolucion se rechaza', () => {
    expect(() =>
      SolicitudDeReprogramacion.crear({
        ...base,
        resueltoPor: UUID_C,
        resueltoEn: AHORA,
      }),
    ).toThrow(ValorInvalidoError);
  });

  it('una resuelta con rastro completo se acepta', () => {
    const solicitud = SolicitudDeReprogramacion.crear({
      ...base,
      estado: EstadoSolicitud.RECHAZADA,
      resueltoPor: UUID_C,
      resueltoEn: AHORA,
      observacion: 'Sin huecos esa semana',
    });

    expect(solicitud.estaPendiente).toBe(false);
  });

  it('solo una aprobada puede apuntar a una cita nueva', () => {
    expect(() =>
      SolicitudDeReprogramacion.crear({
        ...base,
        estado: EstadoSolicitud.RECHAZADA,
        resueltoPor: UUID_C,
        resueltoEn: AHORA,
        citaNuevaId: '6f1a0f3e-0000-4000-8000-000000000009',
      }),
    ).toThrow(ValorInvalidoError);
  });

  it('la cita nueva no puede ser la misma que se reprograma', () => {
    expect(() =>
      SolicitudDeReprogramacion.crear({
        ...base,
        estado: EstadoSolicitud.APROBADA,
        resueltoPor: UUID_C,
        resueltoEn: AHORA,
        citaNuevaId: UUID_B,
      }),
    ).toThrow(ValorInvalidoError);
  });

  it.each(['no-es-uuid', '', '123'])('rechaza un citaId invalido: «%s»', (malo) => {
    expect(() =>
      SolicitudDeReprogramacion.crear({ ...base, citaId: malo }),
    ).toThrow(ValorInvalidoError);
  });

  it('reconstituir NO valida: la fila ya paso por los CHECK', () => {
    // Una fila incoherente no deberia existir, pero si existiera, mapearla no es
    // el momento de descubrirlo: reventar aqui dejaria la pantalla sin poder
    // mostrar un dato que la base acepto.
    expect(() =>
      SolicitudDeReprogramacion.reconstituir({
        ...base,
        estado: EstadoSolicitud.APROBADA,
      }),
    ).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
describe('El enum del dominio y el de Prisma no se separan', () => {
  /*
    MISMA VIGILANCIA QUE `EstadoCita` TIENE EN CITAS. El dominio declara su propio
    enum para no importar Prisma, y el precio de esa independencia es que las dos
    listas pueden divergir en silencio: el adaptador hace un `as unknown as`, asi
    que un valor nuevo en la base llegaria al dominio sin que nada fallara hasta
    el primer `switch` que no lo contemple.
  */
  it('declaran exactamente los mismos valores', () => {
    expect(Object.values(EstadoSolicitud).sort()).toEqual(
      Object.values(EstadoSolicitudReprogramacion).sort(),
    );
  });
});
