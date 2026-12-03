import { DiaSemana as DiaSemanaPrisma } from '@prisma/client';

import { ValorInvalidoError } from '../../../shared/domain/errors/domain.error';
import { ExcepcionHorario } from './entities/excepcion-horario.entity';
import { JornadaSemanal } from './entities/jornada-semanal.entity';
import {
  AperturaSinTramoError,
  BandasSolapadasError,
} from './errors/horarios.errors';
import { BandaHoraria } from './value-objects/banda-horaria.vo';
import {
  DIAS_DE_LA_SEMANA,
  DiaSemana,
  diaSemanaDe,
} from './value-objects/dia-semana.vo';
import { MinutoDelDia } from './value-objects/minuto-del-dia.vo';

/**
 * Pruebas del dominio de Horarios. TypeScript puro: sin Nest, sin base de
 * datos, sin HTTP. Fijan las invariantes de RN-01 (rejilla de 30 min) y RN-02
 * (jornada laboral), y las decisiones que no son evidentes al leer el codigo.
 */

const UUID_DOCTOR = '11111111-1111-4111-8111-111111111111';
const UUID_USUARIO = '22222222-2222-4222-8222-222222222222';

describe('Sincronia del enum DiaSemana entre dominio y Prisma', () => {
  // Mismo guardian que EstadoCita y Especialidad. Que divergencia atrapa:
  // anadir un dia al schema.prisma y olvidarlo aqui haria que el repositorio
  // leyera `DiaSemana[fila.diaSemana]` como undefined, y la jornada de ese dia
  // desapareceria de la rejilla sin error.
  it('las claves coinciden exactamente', () => {
    expect(Object.keys(DiaSemana).sort()).toEqual(
      Object.keys(DiaSemanaPrisma).sort(),
    );
  });

  it('DIAS_DE_LA_SEMANA contiene los siete, empezando en lunes', () => {
    expect(DIAS_DE_LA_SEMANA).toHaveLength(7);
    expect(DIAS_DE_LA_SEMANA[0]).toBe(DiaSemana.LUNES);
    expect(DIAS_DE_LA_SEMANA[6]).toBe(DiaSemana.DOMINGO);
  });

  it('diaSemanaDe traduce sin desplazar el origen', () => {
    // El 2026-10-05 fue lunes. `getUTCDay()` devuelve 1, y la tabla interna se
    // indexa desde DOMINGO, no desde LUNES: confundir ambos origenes desplaza
    // la jornada entera un dia, que es el error que el enum existe para evitar.
    expect(diaSemanaDe(new Date('2026-10-05T00:00:00Z'))).toBe(DiaSemana.LUNES);
    expect(diaSemanaDe(new Date('2026-10-11T00:00:00Z'))).toBe(
      DiaSemana.DOMINGO,
    );
  });
});

describe('MinutoDelDia', () => {
  it('acepta los instantes de la rejilla de 30 minutos', () => {
    expect(MinutoDelDia.crear(540).toHHMM()).toBe('09:00');
    expect(MinutoDelDia.crear(1200).toHHMM()).toBe('20:00');
    expect(MinutoDelDia.crear(0).toHHMM()).toBe('00:00');
  });

  it('rechaza una hora fuera de la rejilla', () => {
    // RN-01: una banda que empezara a las 09:15 produciria huecos que el
    // generador nunca propone, y los primeros quince minutos del dia quedarian
    // invisibles sin que nada lo senalara.
    expect(() => MinutoDelDia.crear(555)).toThrow(ValorInvalidoError);
    expect(() => MinutoDelDia.desdeHHMM('09:15')).toThrow(ValorInvalidoError);
  });

  it('rechaza valores no enteros y fuera de rango', () => {
    expect(() => MinutoDelDia.crear(540.5)).toThrow(ValorInvalidoError);
    expect(() => MinutoDelDia.crear(-30)).toThrow(ValorInvalidoError);
    expect(() => MinutoDelDia.crear(1470)).toThrow(ValorInvalidoError);
  });

  it('admite 24:00 como cierre pero no como inicio de banda', () => {
    // 1440 es la medianoche del dia siguiente: la unica forma de expresar un
    // turno que termina a las 24:00 con limite superior exclusivo.
    const cierre = MinutoDelDia.desdeHHMM('24:00');

    expect(cierre.valor).toBe(1440);
    expect(cierre.esInicioValido()).toBe(false);
    expect(MinutoDelDia.desdeHHMM('09:00').esInicioValido()).toBe(true);
  });

  it('acepta la hora con y sin cero inicial', () => {
    expect(MinutoDelDia.desdeHHMM('9:30').valor).toBe(
      MinutoDelDia.desdeHHMM('09:30').valor,
    );
  });

  it('rechaza un valor de minutos imposible en vez de convertirlo', () => {
    // LA TRAMPA: 09:75 daria 615 minutos, que SI esta en rango y SI es multiplo
    // de 30 por casualidad. Sin la comprobacion explicita de minutos > 59
    // pasaria la validacion y quedaria guardado como 10:15 — un formato
    // invalido convertido en silencio en una hora distinta a la que se escribio.
    expect(() => MinutoDelDia.desdeHHMM('09:75')).toThrow(ValorInvalidoError);
  });

  it('rechaza lo que no tiene formato HH:MM', () => {
    expect(() => MinutoDelDia.desdeHHMM('9')).toThrow(ValorInvalidoError);
    expect(() => MinutoDelDia.desdeHHMM('09:00:00')).toThrow(
      ValorInvalidoError,
    );
    expect(() => MinutoDelDia.desdeHHMM('mediodia')).toThrow(
      ValorInvalidoError,
    );
  });

  it('la ida y vuelta por HH:MM conserva el valor', () => {
    for (let minutos = 0; minutos <= 1440; minutos += 30) {
      expect(MinutoDelDia.desdeHHMM(MinutoDelDia.crear(minutos).toHHMM()).valor).toBe(
        minutos,
      );
    }
  });
});

describe('BandaHoraria', () => {
  it('dos tramos contiguos NO se solapan', () => {
    // ESTA ES LA REGLA DE LA SEMANTICA SEMIABIERTA `[inicio, fin)`, la misma
    // que el `'[)'` del int4range del EXCLUDE. Con limites cerrados, manana y
    // tarde pegadas compartirian su frontera, el sistema las declararia
    // solapadas, y una jornada perfectamente valida seria irrepresentable.
    const manana = BandaHoraria.desdeHHMM('09:00', '12:00');
    const tarde = BandaHoraria.desdeHHMM('12:00', '20:00');

    expect(manana.seSolapaCon(tarde)).toBe(false);
    expect(tarde.seSolapaCon(manana)).toBe(false);
  });

  it('detecta el cruce en los dos sentidos', () => {
    const a = BandaHoraria.desdeHHMM('09:00', '12:00');
    const b = BandaHoraria.desdeHHMM('11:00', '14:00');

    expect(a.seSolapaCon(b)).toBe(true);
    expect(b.seSolapaCon(a)).toBe(true);
  });

  it('detecta la contencion completa', () => {
    const grande = BandaHoraria.desdeHHMM('09:00', '20:00');
    const dentro = BandaHoraria.desdeHHMM('13:00', '14:00');

    expect(grande.seSolapaCon(dentro)).toBe(true);
    expect(dentro.seSolapaCon(grande)).toBe(true);
  });

  it('rechaza un tramo invertido o de duracion cero', () => {
    expect(() => BandaHoraria.desdeHHMM('14:00', '09:00')).toThrow(
      ValorInvalidoError,
    );
    expect(() => BandaHoraria.desdeHHMM('09:00', '09:00')).toThrow(
      ValorInvalidoError,
    );
  });

  it('rechaza una banda que empieza a las 24:00', () => {
    expect(() => BandaHoraria.desdeHHMM('24:00', '24:00')).toThrow(
      ValorInvalidoError,
    );
  });

  it('contiene el inicio y NO el fin', () => {
    const banda = BandaHoraria.desdeHHMM('09:00', '12:00');

    expect(banda.contiene(MinutoDelDia.desdeHHMM('09:00'))).toBe(true);
    expect(banda.contiene(MinutoDelDia.desdeHHMM('11:30'))).toBe(true);
    expect(banda.contiene(MinutoDelDia.desdeHHMM('12:00'))).toBe(false);
  });

  it('calcula su duracion en minutos', () => {
    expect(BandaHoraria.desdeHHMM('09:00', '12:00').duracionEnMinutos()).toBe(
      180,
    );
  });
});

describe('JornadaSemanal', () => {
  const manana = BandaHoraria.desdeHHMM('09:00', '12:00');
  const tarde = BandaHoraria.desdeHHMM('13:00', '20:00');

  it('acepta la jornada tipica de RN-02: manana y tarde con descanso', () => {
    const jornada = JornadaSemanal.crear([
      { dia: DiaSemana.LUNES, banda: manana },
      { dia: DiaSemana.LUNES, banda: tarde },
    ]);

    expect(jornada.bandasDe(DiaSemana.LUNES)).toHaveLength(2);
    expect(jornada.minutosSemanales()).toBe(180 + 420);
  });

  it('ordena las bandas de un dia por hora de inicio', () => {
    // Llegan desordenadas del cliente; la respuesta tiene que ser legible.
    const jornada = JornadaSemanal.crear([
      { dia: DiaSemana.MARTES, banda: tarde },
      { dia: DiaSemana.MARTES, banda: manana },
    ]);

    expect(jornada.bandasDe(DiaSemana.MARTES)[0].inicio.toHHMM()).toBe('09:00');
  });

  it('rechaza dos bandas del mismo dia que se cruzan', () => {
    expect(() =>
      JornadaSemanal.crear([
        { dia: DiaSemana.LUNES, banda: manana },
        { dia: DiaSemana.LUNES, banda: BandaHoraria.desdeHHMM('11:00', '14:00') },
      ]),
    ).toThrow(BandasSolapadasError);
  });

  it('el mensaje del cruce nombra el dia y las dos bandas', () => {
    // Es lo que distingue este error del 23P01 del motor: el usuario necesita
    // saber QUE corregir, y PostgreSQL no se lo dice.
    try {
      JornadaSemanal.crear([
        { dia: DiaSemana.JUEVES, banda: manana },
        { dia: DiaSemana.JUEVES, banda: BandaHoraria.desdeHHMM('11:00', '14:00') },
      ]);
      throw new Error('deberia haber lanzado BandasSolapadasError');
    } catch (error) {
      expect((error as Error).message).toContain('jueves');
      expect((error as Error).message).toContain('09:00-12:00');
      expect((error as Error).message).toContain('11:00-14:00');
    }
  });

  it('la MISMA banda en dias distintos no colisiona', () => {
    const jornada = JornadaSemanal.crear(
      DIAS_DE_LA_SEMANA.map((dia) => ({ dia, banda: manana })),
    );

    expect(jornada.diasLaborables()).toHaveLength(7);
  });

  it('detecta el cruce aunque las bandas lleguen desordenadas', () => {
    // La deteccion compara solo pares CONSECUTIVOS tras ordenar. Si el orden
    // fallara, un cruce entre la primera y la ultima pasaria inadvertido.
    expect(() =>
      JornadaSemanal.crear([
        { dia: DiaSemana.LUNES, banda: BandaHoraria.desdeHHMM('18:00', '20:00') },
        { dia: DiaSemana.LUNES, banda: BandaHoraria.desdeHHMM('09:00', '19:00') },
        { dia: DiaSemana.LUNES, banda: BandaHoraria.desdeHHMM('08:00', '08:30') },
      ]),
    ).toThrow(BandasSolapadasError);
  });

  it('una jornada vacia es valida: el profesional no atiende', () => {
    const jornada = JornadaSemanal.crear([]);

    expect(jornada.estaVacia()).toBe(true);
    expect(jornada.diasLaborables()).toHaveLength(0);
    expect(jornada.minutosSemanales()).toBe(0);
  });

  it('un dia sin bandas devuelve lista vacia, no undefined', () => {
    // "Sin configurar" y "no atiende" son lo mismo a proposito: para la agenda
    // ambos significan que no hay huecos, y un tercer estado obligaria a cada
    // consumidor a distinguirlos sin cambiar la respuesta.
    const jornada = JornadaSemanal.crear([
      { dia: DiaSemana.LUNES, banda: manana },
    ]);

    expect(jornada.bandasDe(DiaSemana.DOMINGO)).toEqual([]);
  });

  it('todas() devuelve los tramos en orden de dia y luego de hora', () => {
    const jornada = JornadaSemanal.crear([
      { dia: DiaSemana.VIERNES, banda: manana },
      { dia: DiaSemana.LUNES, banda: tarde },
      { dia: DiaSemana.LUNES, banda: manana },
    ]);

    expect(jornada.todas().map(({ dia }) => dia)).toEqual([
      DiaSemana.LUNES,
      DiaSemana.LUNES,
      DiaSemana.VIERNES,
    ]);
  });

  it('las bandas de un dia no se pueden mutar desde fuera', () => {
    const jornada = JornadaSemanal.crear([
      { dia: DiaSemana.LUNES, banda: manana },
    ]);

    // Congeladas: una vez validado el conjunto, nadie puede colarle una banda
    // solapada por referencia.
    expect(() =>
      (jornada.bandasDe(DiaSemana.LUNES) as BandaHoraria[]).push(manana),
    ).toThrow();
  });
});

describe('ExcepcionHorario', () => {
  const alta = {
    doctorId: UUID_DOCTOR,
    fecha: new Date('2026-12-25T00:00:00Z'),
    registradoPor: UUID_USUARIO,
  };

  it('un cierre de dia completo es valido sin tramo', () => {
    expect(() =>
      ExcepcionHorario.validarAlta({
        ...alta,
        disponible: false,
        motivo: 'Feriado',
      }),
    ).not.toThrow();
  });

  it('una apertura extraordinaria SIN tramo se rechaza', () => {
    // La exigencia es asimetrica a proposito: un cierre sin tramo cierra el
    // dia, pero una apertura sin tramo abriria de 00:00 a 24:00, que no es lo
    // que nadie quiere expresar. CHECK chk_excepcion_apertura_con_tramo.
    expect(() =>
      ExcepcionHorario.validarAlta({ ...alta, disponible: true }),
    ).toThrow(AperturaSinTramoError);
  });

  it('una apertura CON tramo es valida', () => {
    expect(() =>
      ExcepcionHorario.validarAlta({
        ...alta,
        disponible: true,
        tramo: BandaHoraria.desdeHHMM('09:00', '13:00'),
      }),
    ).not.toThrow();
  });

  it('rechaza identificadores que no son UUID', () => {
    expect(() =>
      ExcepcionHorario.validarAlta({
        ...alta,
        doctorId: 'no-es-uuid',
        disponible: false,
      }),
    ).toThrow(ValorInvalidoError);
  });

  it('rechaza una fecha invalida', () => {
    expect(() =>
      ExcepcionHorario.validarAlta({
        ...alta,
        fecha: new Date('no-es-fecha'),
        disponible: false,
      }),
    ).toThrow(ValorInvalidoError);
  });

  it('rechaza un motivo mas largo que la columna', () => {
    expect(() =>
      ExcepcionHorario.validarAlta({
        ...alta,
        disponible: false,
        motivo: 'x'.repeat(ExcepcionHorario.MAX_MOTIVO + 1),
      }),
    ).toThrow(ValorInvalidoError);
  });

  it('distingue dia completo de tramo, y cierre de apertura', () => {
    const cierreTotal = ExcepcionHorario.crear({
      id: '33333333-3333-4333-8333-333333333333',
      ...alta,
      disponible: false,
      creadoEn: new Date('2026-10-05T12:00:00Z'),
    });
    const aperturaParcial = ExcepcionHorario.crear({
      id: '44444444-4444-4444-8444-444444444444',
      ...alta,
      disponible: true,
      tramo: BandaHoraria.desdeHHMM('09:00', '13:00'),
      creadoEn: new Date('2026-10-05T12:00:00Z'),
    });

    expect(cierreTotal.esDeDiaCompleto()).toBe(true);
    expect(cierreTotal.esCierre()).toBe(true);
    expect(aperturaParcial.esDeDiaCompleto()).toBe(false);
    expect(aperturaParcial.esCierre()).toBe(false);
    expect(cierreTotal.esDelDoctor(UUID_DOCTOR)).toBe(true);
    expect(cierreTotal.esDelDoctor(UUID_USUARIO)).toBe(false);
  });
});
