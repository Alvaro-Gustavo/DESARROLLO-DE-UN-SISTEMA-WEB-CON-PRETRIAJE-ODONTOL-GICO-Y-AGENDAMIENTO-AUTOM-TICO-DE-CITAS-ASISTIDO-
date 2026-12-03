import { ExcepcionHorario } from '../../../horarios/domain/entities/excepcion-horario.entity';
import { JornadaSemanal } from '../../../horarios/domain/entities/jornada-semanal.entity';
import { BandaHoraria } from '../../../horarios/domain/value-objects/banda-horaria.vo';
import { diaSemanaDe } from '../../../horarios/domain/value-objects/dia-semana.vo';
import { MinutoDelDia } from '../../../horarios/domain/value-objects/minuto-del-dia.vo';
import { TramoOcupado } from '../ports/agenda-ocupada.port';
import { FechaLocal } from '../value-objects/fecha-local.vo';

/**
 * Un hueco ofertable: el dia, el tramo local y el instante real en que empieza.
 *
 * Lleva las DOS representaciones a proposito. El `HH:MM` es lo que el paciente
 * lee y lo que el frontend pinta sin volver a convertir nada; el instante ISO es
 * lo que viajara de vuelta en `POST /citas` cuando exista la reserva (fase 4).
 * Si solo viajara el `HH:MM`, el cliente tendria que reconstruir la zona por su
 * cuenta —y seria la segunda implementacion de la conversion que `FechaLocal`
 * centraliza justamente para que haya una sola.
 */
export interface Hueco {
  readonly banda: BandaHoraria;
  readonly inicioUtc: Date;
  readonly finUtc: Date;
}

/** Lo ofertable de un dia natural concreto. */
export interface DisponibilidadDelDia {
  readonly fecha: FechaLocal;
  readonly huecos: readonly Hueco[];
  /**
   * Por que el dia no tiene huecos, cuando no los tiene.
   *
   * Existe porque «no hay nada» y «esta cerrado» se pintan distinto: un dia sin
   * jornada es un dia en blanco, y un dia cerrado por excepcion merece decir por
   * que. Sin este campo el frontend tendria que adivinarlo, y adivinaria mal el
   * caso en que la jornada existe pero las citas la llenaron entera.
   */
  readonly motivoSinHuecos?: MotivoSinHuecos;
}

export enum MotivoSinHuecos {
  /** Ese dia de la semana no esta en la jornada del profesional. */
  FUERA_DE_JORNADA = 'FUERA_DE_JORNADA',
  /** Una excepcion cierra el dia completo. */
  CERRADO_POR_EXCEPCION = 'CERRADO_POR_EXCEPCION',
  /** Hay jornada, pero no queda ni un bloque libre. */
  AGENDA_COMPLETA = 'AGENDA_COMPLETA',
  /** Hay jornada y hueco, pero ya es tarde para reservar hoy (RN-03). */
  ANTICIPACION_INSUFICIENTE = 'ANTICIPACION_INSUFICIENTE',
  /**
   * Queda jornada abierta, pero ningun tramo es lo bastante largo para la
   * duracion pedida.
   *
   * Se distingue de `CERRADO_POR_EXCEPCION` porque la accion que resuelve cada
   * uno es distinta: aqui el paciente puede pedir un tratamiento mas corto, alli
   * no hay nada que pueda hacer.
   */
  DURACION_NO_CABE = 'DURACION_NO_CABE',
}

export interface ParametrosDeRejilla {
  /** Mostrador: el pago verificado no necesita el plazo para comprobar un QR. */
  readonly pagoEnRecepcion?: boolean;
  readonly jornada: JornadaSemanal;
  readonly excepciones: readonly ExcepcionHorario[];
  readonly ocupados: readonly TramoOcupado[];
  readonly desde: FechaLocal;
  readonly hasta: FechaLocal;
  /** Duracion pedida, ya redondeada a bloques enteros por `bloquesPara`. */
  readonly duracionMinutos: number;
  /** El instante «ahora», que entra como dato para que la funcion sea pura. */
  readonly ahora: Date;
}

/**
 * Generador de la rejilla de disponibilidad (RN-01, RN-03, RN-04, RF-06).
 *
 * ES UNA FUNCION PURA, y eso es lo que la hace defendible. No toca la base, no
 * mira el reloj —`ahora` entra como parametro— y no sabe que existe HTTP. Toda la
 * aritmetica de la fase se puede probar con datos en memoria, sin levantar
 * Postgres, y las pruebas que la cubren no son lentas ni intermitentes.
 *
 * EL ORDEN DE LOS PASOS NO ES ARBITRARIO. Cada uno solo puede quitar, nunca
 * anadir, salvo la apertura extraordinaria, que es la unica excepcion y va antes
 * de los recortes para poder ser recortada tambien:
 *
 *   1. Bandas de la jornada para ese dia de la semana (RN-02).
 *   2. Mas las aperturas extraordinarias de ese dia.
 *   3. Menos los cierres: el de dia completo mata el dia; el parcial recorta.
 *   4. Dividir en bloques de 30 min alineados a la rejilla (RN-01).
 *   5. Menos los bloques que pisan una cita que ocupa agenda.
 *   6. Menos los que no cumplen la anticipacion minima de 2 h (RN-03).
 *
 * Invertir 3 y 4 daria bloques que cruzan el borde de un cierre; invertir 2 y 3
 * haria que un cierre de dia completo no pudiera anular una apertura
 * extraordinaria del mismo dia, que es justo lo que recepcion necesita si la
 * clinica cierra por fuerza mayor.
 */
export class CalculadoraDeRejilla {
  /**
   * Anticipacion minima para reservar (RN-03).
   *
   * Dos horas, y el motivo esta en la regla: es el margen para verificar el pago
   * por QR antes de que llegue el paciente. No es un numero de rendimiento.
   */
  static readonly ANTICIPACION_MINIMA_MINUTOS = 120;

  /**
   * Bloques de 30 min que consume una duracion, redondeando HACIA ARRIBA.
   *
   * RN-01: una cita de 45 min ocupa 2 bloques, y el cuarto de hora sobrante es
   * margen de desinfeccion y notas. Redondear hacia abajo encadenaria citas sin
   * respiro y es justo lo que la regla evita.
   */
  static bloquesPara(duracionMinutos: number): number {
    return Math.ceil(duracionMinutos / MinutoDelDia.PASO);
  }

  /** La duracion efectiva que ocupa en la agenda una cita de `duracionMinutos`. */
  static duracionEnBloques(duracionMinutos: number): number {
    return (
      CalculadoraDeRejilla.bloquesPara(duracionMinutos) * MinutoDelDia.PASO
    );
  }

  static calcular(
    parametros: ParametrosDeRejilla,
  ): readonly DisponibilidadDelDia[] {
    const dias: DisponibilidadDelDia[] = [];
    const total = parametros.desde.diasHasta(parametros.hasta);

    for (let i = 0; i <= total; i += 1) {
      dias.push(
        CalculadoraDeRejilla.calcularDia(
          parametros.desde.sumarDias(i),
          parametros,
        ),
      );
    }

    return dias;
  }

  private static calcularDia(
    fecha: FechaLocal,
    parametros: ParametrosDeRejilla,
  ): DisponibilidadDelDia {
    const delDia = parametros.excepciones.filter((e) =>
      FechaLocal.desdePersistencia(e.fecha).equals(fecha),
    );

    // Paso 3, adelantado: un cierre de dia completo hace irrelevante el resto.
    if (delDia.some((e) => e.esCierre() && e.esDeDiaCompleto())) {
      return {
        fecha,
        huecos: [],
        motivoSinHuecos: MotivoSinHuecos.CERRADO_POR_EXCEPCION,
      };
    }

    const base = parametros.jornada.bandasDe(diaSemanaDe(fecha.aFechaUtc()));
    const aperturas = delDia
      .filter((e) => !e.esCierre() && e.tramo !== undefined)
      .map((e) => e.tramo as BandaHoraria);

    const abiertas = [...base, ...aperturas];

    if (abiertas.length === 0) {
      return {
        fecha,
        huecos: [],
        motivoSinHuecos: MotivoSinHuecos.FUERA_DE_JORNADA,
      };
    }

    const cierresParciales = delDia
      .filter((e) => e.esCierre() && e.tramo !== undefined)
      .map((e) => e.tramo as BandaHoraria);

    const ofertables = cierresParciales.reduce(
      (bandas, cierre) => bandas.flatMap((b) => b.restar(cierre)),
      abiertas,
    );

    // Un cierre parcial puede haberse comido el dia entero sin ser un cierre de
    // dia completo: 09:00-20:00 menos 09:00-20:00 no deja nada.
    if (ofertables.length === 0) {
      return {
        fecha,
        huecos: [],
        motivoSinHuecos: MotivoSinHuecos.CERRADO_POR_EXCEPCION,
      };
    }

    const bloques = ofertables.flatMap((banda) =>
      CalculadoraDeRejilla.dividirEnBloques(
        banda,
        fecha,
        parametros.duracionMinutos,
      ),
    );

    if (bloques.length === 0) {
      return {
        fecha,
        huecos: [],
        motivoSinHuecos: MotivoSinHuecos.DURACION_NO_CABE,
      };
    }

    const libres = bloques.filter(
      (hueco) =>
        !CalculadoraDeRejilla.pisaAlgunaCita(hueco, parametros.ocupados),
    );

    const limite = new Date(
      parametros.pagoEnRecepcion
        ? Math.floor(parametros.ahora.getTime() / 60_000) * 60_000
        : parametros.ahora.getTime() +
            CalculadoraDeRejilla.ANTICIPACION_MINIMA_MINUTOS * 60_000,
    );

    const conAnticipacion = libres.filter(
      (hueco) => hueco.inicioUtc.getTime() >= limite.getTime(),
    );

    // El orden de los motivos importa: si la agenda esta llena, decirlo es mas
    // util que decir que ya es tarde, porque lo primero no cambia manana.
    if (conAnticipacion.length === 0) {
      return {
        fecha,
        huecos: [],
        motivoSinHuecos:
          libres.length === 0
            ? MotivoSinHuecos.AGENDA_COMPLETA
            : MotivoSinHuecos.ANTICIPACION_INSUFICIENTE,
      };
    }

    return {
      fecha,
      huecos: CalculadoraDeRejilla.ordenar(conAnticipacion),
    };
  }

  /**
   * Trocea una banda en huecos alineados a la rejilla.
   *
   * Los inicios van de 30 en 30 desde el inicio de la banda, que ya esta alineado
   * —lo garantiza `chk_banda_alineada_a_rejilla` en el motor y `MinutoDelDia` en
   * el dominio—. Un hueco solo se emite si CABE ENTERO: una banda de 09:00 a
   * 10:00 no oferta un hueco de 90 minutos a las 09:00, porque desbordaria la
   * jornada.
   */
  private static dividirEnBloques(
    banda: BandaHoraria,
    fecha: FechaLocal,
    duracionMinutos: number,
  ): readonly Hueco[] {
    const ocupa = CalculadoraDeRejilla.duracionEnBloques(duracionMinutos);
    const huecos: Hueco[] = [];

    for (
      let inicio = banda.inicio.valor;
      inicio + ocupa <= banda.fin.valor;
      inicio += MinutoDelDia.PASO
    ) {
      const tramo = BandaHoraria.desdePersistencia(inicio, inicio + ocupa);

      huecos.push({
        banda: tramo,
        inicioUtc: fecha.instanteDe(tramo.inicio),
        finUtc: fecha.instanteDe(tramo.fin),
      });
    }

    return huecos;
  }

  /**
   * Semiabierto, igual que el EXCLUDE del motor.
   *
   * Una cita que termina justo cuando empieza el hueco NO lo bloquea: es la misma
   * semantica `[inicio, fin)` de `tstzrange(...,'[)')` en `citas`. Si aqui se
   * usara `<=`, la rejilla seria mas restrictiva que la base y esconderia huecos
   * que el motor habria aceptado.
   */
  private static pisaAlgunaCita(
    hueco: Hueco,
    ocupados: readonly TramoOcupado[],
  ): boolean {
    return ocupados.some(
      (tramo) =>
        hueco.inicioUtc.getTime() < tramo.fin.getTime() &&
        tramo.inicio.getTime() < hueco.finUtc.getTime(),
    );
  }

  /**
   * Cronologico, y sin duplicados.
   *
   * Hacen falta las dos cosas porque una apertura extraordinaria puede solaparse
   * con la jornada ordinaria —recepcion abre 19:00-21:00 un dia que ya se
   * trabajaba hasta las 20:00— y entonces el mismo hueco se genera dos veces. Al
   * paciente no se le puede ofrecer dos veces las 19:30.
   */
  private static ordenar(huecos: readonly Hueco[]): readonly Hueco[] {
    const unicos = new Map<number, Hueco>();

    for (const hueco of huecos) {
      unicos.set(hueco.banda.inicio.valor, hueco);
    }

    return [...unicos.values()].sort(
      (a, b) => a.banda.inicio.valor - b.banda.inicio.valor,
    );
  }
}
