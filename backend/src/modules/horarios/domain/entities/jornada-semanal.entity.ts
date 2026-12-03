import { BandasSolapadasError } from '../errors/horarios.errors';
import { BandaHoraria } from '../value-objects/banda-horaria.vo';
import { DIAS_DE_LA_SEMANA, DiaSemana } from '../value-objects/dia-semana.vo';

/** Un tramo de atencion situado en un dia concreto de la semana. */
export interface BandaDeDia {
  readonly dia: DiaSemana;
  readonly banda: BandaHoraria;
}

/**
 * La jornada laboral semanal de un profesional (RN-02, RF-18).
 *
 * ES UN AGREGADO, NO UNA LISTA DE FILAS, y esa es la decision central del
 * modulo. La invariante que hay que proteger —"dos tramos del mismo dia no se
 * cruzan"— no es propiedad de ninguna banda individual: es propiedad del
 * CONJUNTO. Una `HorarioLaboral` suelta no puede saber si choca con otra, igual
 * que una `Cita` no puede saber si se solapa con otra (ver la nota de
 * `Cita.ocupaAgenda`). La diferencia con las citas es que aqui el conjunto
 * completo SI cabe en memoria —siete dias, unas pocas bandas— asi que la
 * invariante se puede sostener en el dominio y no solo en el motor.
 *
 * CONSECUENCIA DE DISENO: LA JORNADA SE REEMPLAZA ENTERA, no banda a banda.
 * Con endpoints por banda, mover la manana de 09:00-12:00 a 10:00-13:00 cuando
 * la tarde arranca a las 13:00 exige borrar e insertar; entre ambas operaciones
 * la semana queda inconsistente, y si la segunda falla el profesional pierde un
 * tramo sin que nadie se lo diga. Un reemplazo completo en una transaccion es
 * atomico y, ademas, idempotente: enviar dos veces la misma jornada no produce
 * un segundo cambio.
 *
 * Inmutable, como el resto del dominio: no hay metodos que muten el conjunto.
 * Redefinir la jornada construye un agregado nuevo.
 */
export class JornadaSemanal {
  /**
   * Bandas agrupadas por dia, cada grupo ordenado por hora de inicio.
   *
   * `ReadonlyMap` y arrays congelados: una vez validado el conjunto, nadie puede
   * colarle una banda solapada por referencia.
   */
  private readonly porDia: ReadonlyMap<DiaSemana, readonly BandaHoraria[]>;

  private constructor(porDia: Map<DiaSemana, readonly BandaHoraria[]>) {
    this.porDia = porDia;
  }

  /**
   * Unica via de construccion validada.
   *
   * Agrupa por dia, ordena cada grupo por hora de inicio y comprueba el
   * solapamiento comparando solo PARES CONSECUTIVOS. Con las bandas ordenadas
   * eso basta: si la banda `i` no se cruza con la `i+1`, tampoco con ninguna
   * posterior, porque todas empiezan mas tarde. Es O(n log n) en vez de O(n²), y
   * —mas importante— el primer cruce que encuentra es el par adyacente, que es
   * el que el usuario reconoce como su error.
   *
   * @param bandas tramos de atencion, en cualquier orden y de cualquier dia.
   * @throws BandasSolapadasError si dos tramos del mismo dia se cruzan.
   */
  static crear(bandas: readonly BandaDeDia[]): JornadaSemanal {
    const agrupadas = new Map<DiaSemana, BandaHoraria[]>();

    for (const { dia, banda } of bandas) {
      const delDia = agrupadas.get(dia);
      if (delDia === undefined) {
        agrupadas.set(dia, [banda]);
      } else {
        delDia.push(banda);
      }
    }

    const validadas = new Map<DiaSemana, readonly BandaHoraria[]>();

    for (const [dia, delDia] of agrupadas) {
      const ordenadas = [...delDia].sort(
        (a, b) => a.inicio.valor - b.inicio.valor,
      );

      for (let i = 0; i + 1 < ordenadas.length; i += 1) {
        if (ordenadas[i].seSolapaCon(ordenadas[i + 1])) {
          throw BandasSolapadasError.entre(dia, ordenadas[i], ordenadas[i + 1]);
        }
      }

      validadas.set(dia, Object.freeze(ordenadas));
    }

    return new JornadaSemanal(validadas);
  }

  /** Reconstruye desde la base sin revalidar. Lo usa solo el adaptador. */
  static reconstituir(bandas: readonly BandaDeDia[]): JornadaSemanal {
    const agrupadas = new Map<DiaSemana, readonly BandaHoraria[]>();

    for (const { dia, banda } of bandas) {
      agrupadas.set(dia, [...(agrupadas.get(dia) ?? []), banda]);
    }

    return new JornadaSemanal(agrupadas);
  }

  /** Jornada sin ningun tramo: el profesional no atiende. */
  static vacia(): JornadaSemanal {
    return new JornadaSemanal(new Map());
  }

  /**
   * Tramos de un dia concreto, ordenados por hora de inicio.
   *
   * Devuelve un array vacio si ese dia no se atiende. Vacio y "no definido" son
   * lo mismo a proposito: no hay un tercer estado que obligue al consumidor a
   * distinguir "cerrado" de "sin configurar", porque para la agenda ambos
   * significan que no hay huecos.
   */
  bandasDe(dia: DiaSemana): readonly BandaHoraria[] {
    return this.porDia.get(dia) ?? [];
  }

  /** Todos los tramos de la semana, en orden de dia y luego de hora. */
  todas(): readonly BandaDeDia[] {
    return DIAS_DE_LA_SEMANA.flatMap((dia) =>
      this.bandasDe(dia).map((banda) => ({ dia, banda })),
    );
  }

  /** Dias con al menos un tramo de atencion. */
  diasLaborables(): readonly DiaSemana[] {
    return DIAS_DE_LA_SEMANA.filter((dia) => this.bandasDe(dia).length > 0);
  }

  /** Minutos de atencion declarados en la semana. Soporta RN-24 y RNF-09. */
  minutosSemanales(): number {
    return this.todas().reduce(
      (total, { banda }) => total + banda.duracionEnMinutos(),
      0,
    );
  }

  estaVacia(): boolean {
    return this.porDia.size === 0;
  }
}
