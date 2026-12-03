import { ValorInvalidoError } from '../../../shared/domain/errors/domain.error';
import { ExcepcionHorario } from '../../horarios/domain/entities/excepcion-horario.entity';
import { JornadaSemanal } from '../../horarios/domain/entities/jornada-semanal.entity';
import { BandaHoraria } from '../../horarios/domain/value-objects/banda-horaria.vo';
import { DiaSemana } from '../../horarios/domain/value-objects/dia-semana.vo';
import { MinutoDelDia } from '../../horarios/domain/value-objects/minuto-del-dia.vo';
import { TramoOcupado } from './ports/agenda-ocupada.port';
import {
  CalculadoraDeRejilla,
  MotivoSinHuecos,
} from './servicios/calculadora-de-rejilla';
import { FechaLocal } from './value-objects/fecha-local.vo';

/*
  PRUEBAS DEL DOMINIO DE DISPONIBILIDAD.

  Todas corren en memoria: la calculadora es una funcion pura y `ahora` entra
  como dato. No hay base, no hay reloj del sistema y no hay intermitencia.

  El hilo conductor es el mismo que las reglas: una jornada, unas excepciones y
  unas citas producen una lista de huecos, y cada prueba fija UN comportamiento
  que si se rompiera produciria un error silencioso en la agenda real.
*/

const DOCTOR = '22222222-2222-4222-8222-222222222222';
const USUARIO = '11111111-1111-4111-8111-111111111111';

/** Un lunes. Elegido a proposito: `2026-10-12` es lunes en el calendario real. */
const LUNES = '2026-10-12';

const banda = (inicio: string, fin: string): BandaHoraria =>
  BandaHoraria.desdeHHMM(inicio, fin);

/** Jornada de L-V 09:00-12:00 y 13:00-20:00, el caso de RN-02. */
const jornadaEstandar = (): JornadaSemanal =>
  JornadaSemanal.crear(
    [
      DiaSemana.LUNES,
      DiaSemana.MARTES,
      DiaSemana.MIERCOLES,
      DiaSemana.JUEVES,
      DiaSemana.VIERNES,
    ].flatMap((dia) => [
      { dia, banda: banda('09:00', '12:00') },
      { dia, banda: banda('13:00', '20:00') },
    ]),
  );

const excepcion = (opciones: {
  fecha: string;
  disponible: boolean;
  tramo?: BandaHoraria;
}): ExcepcionHorario =>
  ExcepcionHorario.crear({
    id: '33333333-3333-4333-8333-333333333333',
    doctorId: DOCTOR,
    fecha: FechaLocal.desdeIso(opciones.fecha).aFechaUtc(),
    disponible: opciones.disponible,
    tramo: opciones.tramo,
    registradoPor: USUARIO,
    creadoEn: new Date('2026-10-01T00:00:00.000Z'),
  });

/** Un instante lo bastante lejano para que RN-03 nunca recorte. */
const MUY_ANTES = new Date('2026-10-01T12:00:00.000Z');

const calcular = (opciones: {
  jornada?: JornadaSemanal;
  excepciones?: readonly ExcepcionHorario[];
  ocupados?: readonly TramoOcupado[];
  desde?: string;
  hasta?: string;
  duracionMinutos?: number;
  ahora?: Date;
  pagoEnRecepcion?: boolean;
}) =>
  CalculadoraDeRejilla.calcular({
    jornada: opciones.jornada ?? jornadaEstandar(),
    excepciones: opciones.excepciones ?? [],
    ocupados: opciones.ocupados ?? [],
    desde: FechaLocal.desdeIso(opciones.desde ?? LUNES),
    hasta: FechaLocal.desdeIso(opciones.hasta ?? LUNES),
    duracionMinutos: opciones.duracionMinutos ?? 30,
    ahora: opciones.ahora ?? MUY_ANTES,
    pagoEnRecepcion: opciones.pagoEnRecepcion,
  });

const horas = (dia: { huecos: readonly { banda: BandaHoraria }[] }): string[] =>
  dia.huecos.map((h) => h.banda.inicio.toHHMM());

describe('FechaLocal', () => {
  it('convierte 09:00 de La Paz a las 13:00 UTC: el desplazamiento es +4 h', () => {
    const fecha = FechaLocal.desdeIso(LUNES);

    expect(
      fecha.instanteDe(MinutoDelDia.desdeHHMM('09:00')).toISOString(),
    ).toBe('2026-10-12T13:00:00.000Z');
  });

  it('sitúa medianoche local en las 04:00 UTC del mismo dia natural', () => {
    expect(FechaLocal.desdeIso(LUNES).inicioDelDia().toISOString()).toBe(
      '2026-10-12T04:00:00.000Z',
    );
  });

  /*
    LA TRAMPA QUE JUSTIFICA QUE ESTE VO EXISTA.

    `new Date('2026-10-12')` es medianoche UTC, que en La Paz son las 20:00 del
    dia 11. Si la conversion se hiciera con el constructor de Date, la rejilla
    ofertaria huecos del dia anterior en el borde. Aqui se fija que no.
  */
  it('un instante de las 02:00 UTC pertenece al dia natural ANTERIOR en La Paz', () => {
    const instante = new Date('2026-10-13T02:00:00.000Z');

    expect(FechaLocal.delInstante(instante).toString()).toBe('2026-10-12');
  });

  it('las 04:00 UTC ya son el dia nuevo en La Paz', () => {
    const instante = new Date('2026-10-13T04:00:00.000Z');

    expect(FechaLocal.delInstante(instante).toString()).toBe('2026-10-13');
  });

  it('rechaza una fecha que encaja en el patron pero no existe', () => {
    expect(() => FechaLocal.desdeIso('2026-02-30')).toThrow(ValorInvalidoError);
  });

  it('rechaza un formato que no es YYYY-MM-DD', () => {
    expect(() => FechaLocal.desdeIso('12/10/2026')).toThrow(ValorInvalidoError);
  });

  it('cuenta dias naturales sin redondeos', () => {
    expect(
      FechaLocal.desdeIso('2026-10-12').diasHasta(
        FechaLocal.desdeIso('2026-11-12'),
      ),
    ).toBe(31);
  });

  it('`finDelDia` es medianoche local del dia siguiente, y es exclusivo', () => {
    expect(FechaLocal.desdeIso(LUNES).finDelDia().toISOString()).toBe(
      '2026-10-13T04:00:00.000Z',
    );
  });

  it('una columna DATE de Prisma entra sin desplazarse', () => {
    const deLaBase = new Date('2026-10-12T00:00:00.000Z');

    expect(FechaLocal.desdePersistencia(deLaBase).toString()).toBe(
      '2026-10-12',
    );
  });
});

describe('BandaHoraria.restar', () => {
  it('deja la banda intacta si no hay cruce', () => {
    const resto = banda('09:00', '12:00').restar(banda('13:00', '14:00'));

    expect(resto.map(String)).toEqual(['09:00-12:00']);
  });

  it('parte la banda en dos cuando el cierre cae en medio', () => {
    const resto = banda('09:00', '20:00').restar(banda('14:00', '16:00'));

    expect(resto.map(String)).toEqual(['09:00-14:00', '16:00-20:00']);
  });

  it('devuelve una sola banda cuando el cierre muerde el principio', () => {
    expect(
      banda('09:00', '12:00').restar(banda('09:00', '10:00')).map(String),
    ).toEqual(['10:00-12:00']);
  });

  it('devuelve una sola banda cuando el cierre muerde el final', () => {
    expect(
      banda('09:00', '12:00').restar(banda('11:00', '12:00')).map(String),
    ).toEqual(['09:00-11:00']);
  });

  it('desaparece cuando el cierre la cubre entera', () => {
    expect(banda('09:00', '12:00').restar(banda('09:00', '12:00'))).toEqual([]);
  });

  /*
    NO EMITIR BANDAS DE DURACION CERO.

    Si `restar` emitiera el trozo vacio cuando el recorte coincide con un extremo,
    `BandaHoraria.crear` lo rechazaria y la consulta caeria con un 500. La prueba
    anterior ya lo cubre por el resultado; esta lo fija por el borde exacto.
  */
  it('un cierre contiguo no genera ningun trozo vacio', () => {
    const resto = banda('09:00', '12:00').restar(banda('12:00', '13:00'));

    expect(resto.map(String)).toEqual(['09:00-12:00']);
    expect(resto.every((b) => b.duracionEnMinutos() > 0)).toBe(true);
  });
});

describe('CalculadoraDeRejilla — rejilla de 30 minutos (RN-01)', () => {
  it('genera inicios cada 30 min, solo en :00 y :30', () => {
    const [dia] = calcular({});

    expect(horas(dia).slice(0, 7)).toEqual([
      '09:00',
      '09:30',
      '10:00',
      '10:30',
      '11:00',
      '11:30',
      '13:00',
    ]);
    expect(horas(dia).every((h) => /:(00|30)$/u.test(h))).toBe(true);
  });

  it('una jornada de 10 h con descanso de 1 h da 20 huecos de 30 min', () => {
    const [dia] = calcular({});

    expect(dia.huecos).toHaveLength(20);
  });

  /*
    EL DESCANSO NO SE OFERTA, Y NO SE CRUZA.

    Dos bandas contiguas en el tiempo pero separadas por el descanso no pueden
    generar un hueco que lo atraviese. Es la consecuencia de trocear CADA banda
    por separado en vez de trocear el intervalo completo del dia.
  */
  it('no oferta ningun hueco dentro del descanso de 12:00 a 13:00', () => {
    const [dia] = calcular({});

    expect(horas(dia)).not.toContain('12:00');
    expect(horas(dia)).not.toContain('12:30');
  });

  it('el ultimo hueco de la manana termina exactamente en el descanso', () => {
    const [dia] = calcular({});
    const manana = dia.huecos.filter((h) => h.banda.fin.valor <= 12 * 60);

    expect(manana[manana.length - 1].banda.toString()).toBe('11:30-12:00');
  });

  it('un sabado sin jornada no oferta nada y lo dice', () => {
    const [dia] = calcular({ desde: '2026-10-17', hasta: '2026-10-17' });

    expect(dia.huecos).toEqual([]);
    expect(dia.motivoSinHuecos).toBe(MotivoSinHuecos.FUERA_DE_JORNADA);
  });

  it('recorre todos los dias del rango, incluidos los vacios', () => {
    const dias = calcular({ desde: '2026-10-12', hasta: '2026-10-18' });

    expect(dias).toHaveLength(7);
    expect(dias.map((d) => d.fecha.toString())).toEqual([
      '2026-10-12',
      '2026-10-13',
      '2026-10-14',
      '2026-10-15',
      '2026-10-16',
      '2026-10-17',
      '2026-10-18',
    ]);
  });
});

describe('CalculadoraDeRejilla — duracion pedida', () => {
  it('45 minutos ocupan 2 bloques: RN-01 redondea HACIA ARRIBA', () => {
    expect(CalculadoraDeRejilla.bloquesPara(45)).toBe(2);
    expect(CalculadoraDeRejilla.duracionEnBloques(45)).toBe(60);
  });

  it('30 minutos justos ocupan 1 bloque, no 2', () => {
    expect(CalculadoraDeRejilla.duracionEnBloques(30)).toBe(30);
  });

  it('1 minuto ya ocupa un bloque entero', () => {
    expect(CalculadoraDeRejilla.duracionEnBloques(1)).toBe(30);
  });

  it('un hueco de 45 min se oferta como tramo de 60 y no desborda la banda', () => {
    const [dia] = calcular({ duracionMinutos: 45 });
    const manana = dia.huecos.filter((h) => h.banda.fin.valor <= 12 * 60);

    expect(manana.map((h) => h.banda.toString())).toEqual([
      '09:00-10:00',
      '09:30-10:30',
      '10:00-11:00',
      '10:30-11:30',
      '11:00-12:00',
    ]);
  });

  it('si la duracion no cabe en ninguna banda, lo dice en vez de callar', () => {
    const jornada = JornadaSemanal.crear([
      { dia: DiaSemana.LUNES, banda: banda('09:00', '10:00') },
    ]);

    const [dia] = calcular({ jornada, duracionMinutos: 90 });

    expect(dia.huecos).toEqual([]);
    expect(dia.motivoSinHuecos).toBe(MotivoSinHuecos.DURACION_NO_CABE);
  });
});

describe('CalculadoraDeRejilla — excepciones de calendario (RN-02)', () => {
  it('un cierre de dia completo vacia el dia', () => {
    const [dia] = calcular({
      excepciones: [excepcion({ fecha: LUNES, disponible: false })],
    });

    expect(dia.huecos).toEqual([]);
    expect(dia.motivoSinHuecos).toBe(MotivoSinHuecos.CERRADO_POR_EXCEPCION);
  });

  it('un cierre parcial recorta solo su tramo', () => {
    const [dia] = calcular({
      excepciones: [
        excepcion({
          fecha: LUNES,
          disponible: false,
          tramo: banda('10:00', '11:00'),
        }),
      ],
    });

    expect(horas(dia)).not.toContain('10:00');
    expect(horas(dia)).not.toContain('10:30');
    expect(horas(dia)).toContain('09:30');
    expect(horas(dia)).toContain('11:00');
  });

  it('una apertura extraordinaria anade huecos fuera de la jornada', () => {
    const [dia] = calcular({
      desde: '2026-10-17',
      hasta: '2026-10-17',
      excepciones: [
        excepcion({
          fecha: '2026-10-17',
          disponible: true,
          tramo: banda('09:00', '11:00'),
        }),
      ],
    });

    expect(horas(dia)).toEqual(['09:00', '09:30', '10:00', '10:30']);
  });

  /*
    ORDEN DE PRECEDENCIA: EL CIERRE DE DIA COMPLETO GANA.

    Si la clinica cierra por fuerza mayor, recepcion registra un cierre de dia
    completo y eso tiene que anular tambien la apertura extraordinaria que
    hubiera. Invertir el orden dejaria huecos ofertables un dia cerrado.
  */
  it('un cierre de dia completo anula una apertura extraordinaria del mismo dia', () => {
    const [dia] = calcular({
      desde: '2026-10-17',
      hasta: '2026-10-17',
      excepciones: [
        excepcion({
          fecha: '2026-10-17',
          disponible: true,
          tramo: banda('09:00', '11:00'),
        }),
        excepcion({ fecha: '2026-10-17', disponible: false }),
      ],
    });

    expect(dia.huecos).toEqual([]);
    expect(dia.motivoSinHuecos).toBe(MotivoSinHuecos.CERRADO_POR_EXCEPCION);
  });

  it('un cierre parcial tambien recorta una apertura extraordinaria', () => {
    const [dia] = calcular({
      desde: '2026-10-17',
      hasta: '2026-10-17',
      excepciones: [
        excepcion({
          fecha: '2026-10-17',
          disponible: true,
          tramo: banda('09:00', '12:00'),
        }),
        excepcion({
          fecha: '2026-10-17',
          disponible: false,
          tramo: banda('10:00', '11:00'),
        }),
      ],
    });

    expect(horas(dia)).toEqual(['09:00', '09:30', '11:00', '11:30']);
  });

  it('una excepcion de otro dia no afecta al dia consultado', () => {
    const [dia] = calcular({
      excepciones: [excepcion({ fecha: '2026-10-13', disponible: false })],
    });

    expect(dia.huecos).toHaveLength(20);
  });

  it('un cierre parcial que cubre la jornada entera vacia el dia', () => {
    const jornada = JornadaSemanal.crear([
      { dia: DiaSemana.LUNES, banda: banda('09:00', '12:00') },
    ]);

    const [dia] = calcular({
      jornada,
      excepciones: [
        excepcion({
          fecha: LUNES,
          disponible: false,
          tramo: banda('09:00', '12:00'),
        }),
      ],
    });

    expect(dia.huecos).toEqual([]);
    expect(dia.motivoSinHuecos).toBe(MotivoSinHuecos.CERRADO_POR_EXCEPCION);
  });

  it('una apertura que solapa la jornada no duplica huecos', () => {
    const [dia] = calcular({
      excepciones: [
        excepcion({
          fecha: LUNES,
          disponible: true,
          tramo: banda('19:00', '21:00'),
        }),
      ],
    });

    const alas1930 = horas(dia).filter((h) => h === '19:30');

    expect(alas1930).toHaveLength(1);
    expect(horas(dia)).toContain('20:00');
    expect(horas(dia)).toContain('20:30');
  });
});

describe('CalculadoraDeRejilla — citas ya tomadas', () => {
  const citaDe = (inicio: string, fin: string): TramoOcupado => ({
    inicio: FechaLocal.desdeIso(LUNES).instanteDe(
      MinutoDelDia.desdeHHMM(inicio),
    ),
    fin: FechaLocal.desdeIso(LUNES).instanteDe(MinutoDelDia.desdeHHMM(fin)),
  });

  it('quita los huecos que pisa una cita', () => {
    const [dia] = calcular({ ocupados: [citaDe('10:00', '11:00')] });

    expect(horas(dia)).not.toContain('10:00');
    expect(horas(dia)).not.toContain('10:30');
    expect(horas(dia)).toContain('09:30');
    expect(horas(dia)).toContain('11:00');
  });

  /*
    SEMIABIERTO, IGUAL QUE EL MOTOR.

    Una cita que termina a las 10:00 no bloquea el hueco de las 10:00. Es la misma
    semantica de `tstzrange(...,'[)')` del EXCLUDE. Si aqui se usara `<=`, la
    rejilla seria mas restrictiva que la base y esconderia huecos validos.
  */
  it('una cita contigua no bloquea el hueco siguiente', () => {
    const [dia] = calcular({ ocupados: [citaDe('09:00', '10:00')] });

    expect(horas(dia)).toContain('10:00');
    expect(horas(dia)).not.toContain('09:00');
    expect(horas(dia)).not.toContain('09:30');
  });

  it('una cita de 45 min bloquea los dos bloques que toca', () => {
    const [dia] = calcular({ ocupados: [citaDe('09:30', '10:30')] });

    expect(horas(dia)).toContain('09:00');
    expect(horas(dia)).not.toContain('09:30');
    expect(horas(dia)).not.toContain('10:00');
    expect(horas(dia)).toContain('10:30');
  });

  it('la agenda llena se declara como tal', () => {
    const jornada = JornadaSemanal.crear([
      { dia: DiaSemana.LUNES, banda: banda('09:00', '10:00') },
    ]);

    const [dia] = calcular({ jornada, ocupados: [citaDe('09:00', '10:00')] });

    expect(dia.huecos).toEqual([]);
    expect(dia.motivoSinHuecos).toBe(MotivoSinHuecos.AGENDA_COMPLETA);
  });

  it('una cita de otro dia no afecta', () => {
    const otroDia: TramoOcupado = {
      inicio: new Date('2026-10-13T13:00:00.000Z'),
      fin: new Date('2026-10-13T14:00:00.000Z'),
    };

    const [dia] = calcular({ ocupados: [otroDia] });

    expect(dia.huecos).toHaveLength(20);
  });
});

describe('CalculadoraDeRejilla — anticipacion minima (RN-03)', () => {
  it('el mostrador ofrece el minuto actual sin habilitarlo en el portal del paciente', () => {
    const ahora = new Date('2026-10-12T13:30:35.000Z');
    expect(horas(calcular({ ahora, pagoEnRecepcion: true })[0])).toContain(
      '09:30',
    );
    expect(horas(calcular({ ahora })[0])).not.toContain('09:30');
  });
  it('el mostrador con pago verificado ofrece horarios cercanos sin ofrecer el pasado', () => {
    const [dia] = calcular({
      ahora: new Date('2026-10-12T13:10:00.000Z'),
      pagoEnRecepcion: true,
    });
    expect(horas(dia)).not.toContain('09:00');
    expect(horas(dia)).toContain('09:30');
    expect(horas(dia)).toContain('10:00');
  });

  it('descarta los huecos a menos de 2 h', () => {
    // 09:00 La Paz = 13:00 UTC. Con el limite en 13:00 UTC, el hueco de las 11:00
    // local (15:00 UTC) ya cumple, y los de 09:00 y 09:30 no.
    const ahora = new Date('2026-10-12T13:00:00.000Z'); // 09:00 local

    const [dia] = calcular({ ahora });

    expect(horas(dia)).not.toContain('09:00');
    expect(horas(dia)).not.toContain('09:30');
    expect(horas(dia)).not.toContain('10:30');
    expect(horas(dia)).toContain('11:00');
  });

  it('el hueco a exactamente 2 h SI se oferta: el limite es inclusivo', () => {
    const ahora = new Date('2026-10-12T13:00:00.000Z'); // 09:00 local

    const [dia] = calcular({ ahora });

    // 11:00 local = 15:00 UTC = 09:00 + 2 h exactas.
    expect(horas(dia)).toContain('11:00');
  });

  it('distingue «ya es tarde» de «agenda llena»', () => {
    const jornada = JornadaSemanal.crear([
      { dia: DiaSemana.LUNES, banda: banda('09:00', '10:00') },
    ]);

    const [dia] = calcular({
      jornada,
      ahora: new Date('2026-10-12T13:00:00.000Z'),
    });

    expect(dia.huecos).toEqual([]);
    expect(dia.motivoSinHuecos).toBe(MotivoSinHuecos.ANTICIPACION_INSUFICIENTE);
  });

  /*
    SI LA AGENDA ESTA LLENA, ESO SE DICE ANTES.

    El motivo no es cosmetico: «agenda completa» no cambia manana y «ya es tarde»
    si. Dar el segundo cuando aplica el primero mandaria al paciente a volver a
    intentarlo para nada.
  */
  it('cuando coinciden los dos motivos, gana «agenda completa»', () => {
    const jornada = JornadaSemanal.crear([
      { dia: DiaSemana.LUNES, banda: banda('09:00', '10:00') },
    ]);

    const [dia] = calcular({
      jornada,
      ocupados: [
        {
          inicio: FechaLocal.desdeIso(LUNES).instanteDe(
            MinutoDelDia.desdeHHMM('09:00'),
          ),
          fin: FechaLocal.desdeIso(LUNES).instanteDe(
            MinutoDelDia.desdeHHMM('10:00'),
          ),
        },
      ],
      ahora: new Date('2026-10-12T13:00:00.000Z'),
    });

    expect(dia.motivoSinHuecos).toBe(MotivoSinHuecos.AGENDA_COMPLETA);
  });

  it('un dia pasado no oferta nada', () => {
    const [dia] = calcular({
      ahora: new Date('2026-10-20T13:00:00.000Z'),
    });

    expect(dia.huecos).toEqual([]);
  });

  it('RN-04: no hay tope de anticipacion, un dia lejano oferta igual', () => {
    const [dia] = calcular({
      desde: '2027-03-15',
      hasta: '2027-03-15',
      ahora: MUY_ANTES,
    });

    // 2027-03-15 es lunes.
    expect(dia.huecos).toHaveLength(20);
  });
});

describe('CalculadoraDeRejilla — forma de la salida', () => {
  it('los huecos salen en orden cronologico', () => {
    const [dia] = calcular({
      excepciones: [
        excepcion({
          fecha: LUNES,
          disponible: true,
          tramo: banda('08:00', '09:00'),
        }),
      ],
    });

    const minutos = dia.huecos.map((h) => h.banda.inicio.valor);

    expect(minutos).toEqual([...minutos].sort((a, b) => a - b));
    expect(horas(dia)[0]).toBe('08:00');
  });

  it('cada hueco lleva el instante UTC correcto', () => {
    const [dia] = calcular({});

    expect(dia.huecos[0].inicioUtc.toISOString()).toBe(
      '2026-10-12T13:00:00.000Z',
    );
    expect(dia.huecos[0].finUtc.toISOString()).toBe('2026-10-12T13:30:00.000Z');
  });

  it('un dia con huecos no lleva motivo', () => {
    const [dia] = calcular({});

    expect(dia.motivoSinHuecos).toBeUndefined();
  });
});
