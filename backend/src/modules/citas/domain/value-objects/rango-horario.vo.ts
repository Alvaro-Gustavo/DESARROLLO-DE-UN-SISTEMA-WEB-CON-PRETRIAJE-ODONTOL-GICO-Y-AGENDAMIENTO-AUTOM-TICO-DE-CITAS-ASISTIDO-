import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

/**
 * Franja horaria de una cita: un intervalo semiabierto [inicio, fin).
 *
 * LOS LIMITES IMPORTAN Y NO SON ARBITRARIOS. El EXCLUDE de la base se declara
 * como `tstzrange(fecha_hora_inicio, fecha_hora_fin, '[)')`, es decir, el
 * instante final NO pertenece al intervalo. Consecuencia practica: una cita de
 * 09:00 a 10:00 y otra de 10:00 a 11:00 NO se solapan, y el motor las acepta
 * para el mismo doctor. Si este value object usara limites cerrados, el dominio
 * rechazaria agendas que la base considera validas y la clinica perderia media
 * hora entre cada paciente sin que nadie supiera por que.
 *
 * Esta validacion NO sustituye a la de la base. El EXCLUDE es la unica garantia
 * real frente a dos peticiones concurrentes; esto falla antes, con un mensaje
 * util, y cubre el caso de un unico cliente. Asi lo dice el propio COMMENT de
 * la tabla: "Complementa la validacion de dominio, no la sustituye."
 */
export class RangoHorario {
  /**
   * Cinco minutos. Por debajo de eso no es una cita sino un error de tecleo, y
   * ademas abre la puerta a intervalos de duracion cero, que en un tstzrange
   * producen un rango VACIO. Un rango vacio no se solapa con nada, asi que una
   * cita de duracion cero burlaria el EXCLUDE por completo.
   */
  static readonly DURACION_MINIMA_MINUTOS = 5;

  /**
   * Ocho horas. Ninguna intervencion odontologica ocupa una jornada entera; un
   * rango asi es casi siempre un fin mal tecleado —el dia siguiente en vez del
   * mismo— y bloquearia la agenda del doctor durante toda la jornada.
   */
  static readonly DURACION_MAXIMA_MINUTOS = 480;

  private constructor(
    public readonly inicio: Date,
    public readonly fin: Date,
  ) {}

  /**
   * Construye desde la entrada del cliente, en formato ISO 8601 con zona.
   *
   * Se exige la zona explicita. Una cadena como '2026-10-01T09:00:00' sin
   * sufijo la interpreta JavaScript en la zona del SERVIDOR, de modo que la
   * misma peticion agendaria a horas distintas segun donde corra el proceso. La
   * columna es timestamptz y guarda un instante absoluto: el cliente debe decir
   * cual.
   */
  static crear(inicioIso: string, finIso: string): RangoHorario {
    const inicio = RangoHorario.parsear(inicioIso, 'inicio');
    const fin = RangoHorario.parsear(finIso, 'fin');

    // Duplica el CHECK chk_rango_horario_valido de la migracion. No es
    // redundancia inutil: la base es la ultima linea y devuelve un error opaco
    // de constraint; el dominio da un mensaje util y falla antes de abrir una
    // transaccion.
    if (fin.getTime() <= inicio.getTime()) {
      throw new ValorInvalidoError(
        'La hora de fin debe ser posterior a la de inicio',
      );
    }

    const duracion = (fin.getTime() - inicio.getTime()) / 60_000;

    if (duracion < RangoHorario.DURACION_MINIMA_MINUTOS) {
      throw new ValorInvalidoError(
        `La cita debe durar al menos ${RangoHorario.DURACION_MINIMA_MINUTOS} minutos`,
      );
    }
    if (duracion > RangoHorario.DURACION_MAXIMA_MINUTOS) {
      throw new ValorInvalidoError(
        `La cita no puede durar mas de ${RangoHorario.DURACION_MAXIMA_MINUTOS} minutos`,
      );
    }

    return new RangoHorario(inicio, fin);
  }

  /** Reconstruye desde la base sin revalidar. Ver FechaNacimiento.desdePersistencia. */
  static desdePersistencia(inicio: Date, fin: Date): RangoHorario {
    return new RangoHorario(inicio, fin);
  }

  duracionMinutos(): number {
    return (this.fin.getTime() - this.inicio.getTime()) / 60_000;
  }

  /**
   * Solapamiento con limites `[)`, identico al operador `&&` de tstzrange.
   *
   * Dos intervalos se solapan si cada uno empieza antes de que el otro termine.
   * La comparacion es ESTRICTA en ambos lados, y de ahi sale que 09:00-10:00 y
   * 10:00-11:00 sean compatibles: el segundo empieza exactamente cuando el
   * primero deja de estar ocupado.
   */
  seSolapaCon(otro: RangoHorario): boolean {
    return (
      this.inicio.getTime() < otro.fin.getTime() &&
      otro.inicio.getTime() < this.fin.getTime()
    );
  }

  equals(otro: RangoHorario): boolean {
    return (
      this.inicio.getTime() === otro.inicio.getTime() &&
      this.fin.getTime() === otro.fin.getTime()
    );
  }

  private static parsear(entrada: string, campo: string): Date {
    if (typeof entrada !== 'string' || entrada.trim().length === 0) {
      throw new ValorInvalidoError(`La fecha y hora de ${campo} es obligatoria`);
    }

    // Se exige zona explicita: 'Z' o un desplazamiento +HH:MM / -HH:MM.
    if (!/(?:Z|[+-]\d{2}:\d{2})$/u.test(entrada.trim())) {
      throw new ValorInvalidoError(
        `La fecha y hora de ${campo} debe incluir la zona horaria (por ejemplo, 2026-10-01T09:00:00Z)`,
      );
    }

    const fecha = new Date(entrada);
    if (Number.isNaN(fecha.getTime())) {
      throw new ValorInvalidoError(
        `La fecha y hora de ${campo} no es una fecha valida`,
      );
    }

    return fecha;
  }
}
