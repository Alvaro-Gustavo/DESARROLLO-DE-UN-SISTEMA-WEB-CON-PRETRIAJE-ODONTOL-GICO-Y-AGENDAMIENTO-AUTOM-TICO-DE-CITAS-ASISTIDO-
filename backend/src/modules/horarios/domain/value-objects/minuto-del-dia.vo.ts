import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

/**
 * Un instante del dia expresado en minutos desde medianoche.
 *
 * POR QUE MINUTOS Y NO `time`. La columna de la base es `SMALLINT`, no `time`, y
 * la decision se razona en la migracion 20261005120100_agenda_reservas: un
 * `time` sin zona comparado contra un `timestamptz` arrastra una conversion
 * implicita en cada consulta de disponibilidad, que es exactamente donde se
 * cuelan los errores de una hora. Un entero no se puede interpretar mal. El huso
 * es unico y fijo —America/La_Paz, RN-02 y RNF-08— y la conversion a fecha real
 * ocurre una sola vez, explicita, en la capa que genera la rejilla.
 *
 * POR QUE LA API HABLA `HH:MM` Y LA BASE GUARDA MINUTOS. Son dos audiencias
 * distintas: 540 es inequivoco para el motor y opaco para una persona. Este VO
 * es el UNICO punto de conversion entre ambas representaciones, de modo que no
 * hay dos sitios donde equivocarse con un `/ 60`.
 *
 * RANGO 0..1440, no 0..1439. El 1440 es la medianoche del dia siguiente usada
 * como CIERRE de banda, y es la unica forma de expresar un turno que termina a
 * las 24:00 con un limite superior exclusivo. Como instante de inicio no tiene
 * sentido, y por eso `esInicioValido()` existe aparte.
 *
 * ALINEACION A LA REJILLA DE 30 MINUTOS (RN-01). No es una comodidad: una banda
 * que empezara a las 09:15 produciria huecos que el generador nunca propone
 * —solo oferta :00 y :30—, y los primeros quince minutos del dia quedarian
 * invisibles sin que nada lo senalara. Alinear la jornada declarada a la rejilla
 * ofertable es lo que hace que ambas coincidan. El CHECK
 * `chk_banda_alineada_a_rejilla` lo impone tambien en el motor.
 */
export class MinutoDelDia {
  /** Medianoche. Minimo valor admitido como inicio de banda. */
  static readonly MINIMO = 0;

  /**
   * Medianoche del dia siguiente. Solo valido como FIN de banda; ver la nota de
   * la clase.
   */
  static readonly MAXIMO = 1440;

  /** Paso de la rejilla de RN-01, en minutos. */
  static readonly PASO = 30;

  private static readonly PATRON_HHMM = /^([0-9]{1,2}):([0-9]{2})$/u;

  private constructor(public readonly valor: number) {}

  /**
   * Construye desde minutos desde medianoche.
   *
   * @param minutos entero en [0, 1440] y multiplo de 30.
   * @throws ValorInvalidoError si no es entero, sale del rango o no esta
   *   alineado a la rejilla.
   */
  static crear(minutos: number): MinutoDelDia {
    if (!Number.isInteger(minutos)) {
      throw new ValorInvalidoError(
        'La hora debe expresarse en minutos enteros desde medianoche',
      );
    }
    if (minutos < MinutoDelDia.MINIMO || minutos > MinutoDelDia.MAXIMO) {
      throw new ValorInvalidoError(
        `La hora debe estar entre ${MinutoDelDia.MINIMO} y ${MinutoDelDia.MAXIMO} minutos desde medianoche`,
      );
    }
    if (minutos % MinutoDelDia.PASO !== 0) {
      throw new ValorInvalidoError(
        `La hora debe caer en la rejilla de ${MinutoDelDia.PASO} minutos: solo :00 y :30`,
      );
    }

    return new MinutoDelDia(minutos);
  }

  /**
   * Construye desde el formato que habla la API.
   *
   * Acepta `9:00` y `09:00` indistintamente, y `24:00` como cierre de jornada.
   *
   * @param texto hora en formato `HH:MM`.
   * @throws ValorInvalidoError si el formato no encaja, si los minutos exceden
   *   59, o si el instante resultante no pasa las reglas de `crear`.
   */
  static desdeHHMM(texto: string): MinutoDelDia {
    const coincidencia = MinutoDelDia.PATRON_HHMM.exec(texto.trim());

    if (coincidencia === null) {
      throw new ValorInvalidoError(
        `La hora '${texto}' no tiene el formato HH:MM`,
      );
    }

    const horas = Number(coincidencia[1]);
    const minutos = Number(coincidencia[2]);

    // Se comprueba aparte de `crear` porque 09:75 daria 615 minutos, que SI
    // esta en rango y SI es multiplo de 30 por casualidad: pasaria la
    // validacion de abajo y quedaria guardado como 10:15. Un formato invalido
    // tiene que fallar como formato, no convertirse en una hora distinta.
    if (minutos > 59) {
      throw new ValorInvalidoError(
        `La hora '${texto}' tiene un valor de minutos imposible`,
      );
    }

    return MinutoDelDia.crear(horas * 60 + minutos);
  }

  /** Reconstruye desde la base sin revalidar. Ver NumeroColegiatura. */
  static desdePersistencia(minutos: number): MinutoDelDia {
    return new MinutoDelDia(minutos);
  }

  /**
   * ¿Puede este instante abrir una banda?
   *
   * Las 24:00 no: una banda que empieza al final del dia no contiene ningun
   * minuto, y el CHECK `chk_banda_horaria_valida` la rechazaria despues con un
   * error del motor en vez de uno util.
   */
  esInicioValido(): boolean {
    return this.valor < MinutoDelDia.MAXIMO;
  }

  /** Representacion para la API y para los mensajes de error. */
  toHHMM(): string {
    const horas = Math.floor(this.valor / 60);
    const minutos = this.valor % 60;

    return `${String(horas).padStart(2, '0')}:${String(minutos).padStart(2, '0')}`;
  }

  esAnteriorA(otro: MinutoDelDia): boolean {
    return this.valor < otro.valor;
  }

  equals(otro: MinutoDelDia): boolean {
    return this.valor === otro.valor;
  }

  toString(): string {
    return this.toHHMM();
  }
}
