import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import { MinutoDelDia } from './minuto-del-dia.vo';

/**
 * Un tramo continuo de atencion dentro de un dia: `[inicio, fin)`.
 *
 * SEMANTICA SEMIABIERTA, igual que el `'[)'` del `int4range` del EXCLUDE y que
 * el `tstzrange(..., '[)')` de las citas. Es lo que permite que 09:00-12:00 y
 * 12:00-20:00 sean contiguas y NO se solapen: el minuto 720 pertenece a la
 * segunda y no a la primera. Con limites cerrados, dos bandas consecutivas
 * compartirian su frontera, el sistema las declararia solapadas y una jornada
 * perfectamente valida —manana y tarde pegadas— seria irrepresentable.
 *
 * POR QUE EL DOMINIO COMPRUEBA EL SOLAPAMIENTO SI LA BASE YA LO IMPIDE. El
 * EXCLUDE rechaza una fila a la vez, y la jornada se define de golpe: un PUT
 * trae todas las bandas de la semana. Detectar el cruce aqui permite (a) decir
 * CUALES se cruzan, en vez de devolver un 23P01 opaco, y (b) —lo importante—
 * fallar ANTES de empezar a escribir, porque la definicion de jornada borra las
 * bandas anteriores y las vuelve a insertar. Sin esta comprobacion, un
 * solapamiento detectado a mitad de la insercion abortaria la transaccion con
 * el motor como unica red.
 */
export class BandaHoraria {
  private constructor(
    readonly inicio: MinutoDelDia,
    readonly fin: MinutoDelDia,
  ) {}

  /**
   * Unica via de construccion validada.
   *
   * @param inicio instante de apertura; no puede ser las 24:00.
   * @param fin instante de cierre, exclusivo; debe ser posterior al inicio.
   * @throws ValorInvalidoError si el inicio no puede abrir banda o si el tramo
   *   esta invertido o vacio.
   */
  static crear(inicio: MinutoDelDia, fin: MinutoDelDia): BandaHoraria {
    if (!inicio.esInicioValido()) {
      throw new ValorInvalidoError(
        'Una banda no puede empezar a las 24:00: no contendria ningun minuto',
      );
    }
    if (!inicio.esAnteriorA(fin)) {
      throw new ValorInvalidoError(
        `La banda ${inicio.toHHMM()}-${fin.toHHMM()} termina antes de empezar, o dura cero minutos`,
      );
    }

    return new BandaHoraria(inicio, fin);
  }

  /** Atajo para construir desde el formato de la API. */
  static desdeHHMM(inicio: string, fin: string): BandaHoraria {
    return BandaHoraria.crear(
      MinutoDelDia.desdeHHMM(inicio),
      MinutoDelDia.desdeHHMM(fin),
    );
  }

  /** Reconstruye desde la base sin revalidar. */
  static desdePersistencia(inicio: number, fin: number): BandaHoraria {
    return new BandaHoraria(
      MinutoDelDia.desdePersistencia(inicio),
      MinutoDelDia.desdePersistencia(fin),
    );
  }

  /**
   * ¿Se cruzan los dos tramos?
   *
   * Dos intervalos semiabiertos se solapan si cada uno empieza antes de que
   * termine el otro. Es la traduccion exacta del operador `&&` de PostgreSQL
   * sobre rangos `'[)'`, y por eso devuelve lo mismo que el EXCLUDE: dos bandas
   * contiguas dan `false`.
   */
  seSolapaCon(otra: BandaHoraria): boolean {
    return (
      this.inicio.valor < otra.fin.valor && otra.inicio.valor < this.fin.valor
    );
  }

  /** Minutos de atencion que aporta el tramo. */
  duracionEnMinutos(): number {
    return this.fin.valor - this.inicio.valor;
  }

  /** ¿Cae este instante dentro del tramo? Semiabierto: el fin queda fuera. */
  contiene(minuto: MinutoDelDia): boolean {
    return minuto.valor >= this.inicio.valor && minuto.valor < this.fin.valor;
  }

  /**
   * Lo que queda de este tramo al quitarle otro.
   *
   * Es la operacion que necesita un CIERRE PARCIAL: la jornada dice 09:00-20:00
   * y una excepcion cierra 14:00-16:00, asi que lo ofertable son dos bandas,
   * 09:00-14:00 y 16:00-20:00.
   *
   * Devuelve de 0 a 2 bandas, y los cuatro casos son los unicos posibles con
   * intervalos semiabiertos:
   *
   *   - sin cruce            -> [this], intacto
   *   - el otro cubre todo   -> [], el tramo desaparece
   *   - el otro muerde un extremo -> una banda
   *   - el otro cae en medio -> dos bandas
   *
   * NUNCA devuelve una banda de duracion cero: cuando el recorte coincide
   * exactamente con un extremo, ese trozo no se emite. Emitirlo reventaria en
   * `BandaHoraria.crear`, que rechaza las bandas vacias, y ademas seria mentira:
   * un tramo de cero minutos no es un hueco ofertable.
   */
  restar(aQuitar: BandaHoraria): readonly BandaHoraria[] {
    if (!this.seSolapaCon(aQuitar)) {
      return [this];
    }

    const trozos: BandaHoraria[] = [];

    if (this.inicio.valor < aQuitar.inicio.valor) {
      trozos.push(
        BandaHoraria.desdePersistencia(this.inicio.valor, aQuitar.inicio.valor),
      );
    }
    if (aQuitar.fin.valor < this.fin.valor) {
      trozos.push(
        BandaHoraria.desdePersistencia(aQuitar.fin.valor, this.fin.valor),
      );
    }

    return trozos;
  }

  equals(otra: BandaHoraria): boolean {
    return this.inicio.equals(otra.inicio) && this.fin.equals(otra.fin);
  }

  toString(): string {
    return `${this.inicio.toHHMM()}-${this.fin.toHHMM()}`;
  }
}
