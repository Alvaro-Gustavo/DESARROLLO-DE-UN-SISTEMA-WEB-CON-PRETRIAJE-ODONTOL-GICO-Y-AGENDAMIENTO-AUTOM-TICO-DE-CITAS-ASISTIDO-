import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import { MinutoDelDia } from '../../../horarios/domain/value-objects/minuto-del-dia.vo';

/**
 * Un dia del calendario en la zona del consultorio, sin hora.
 *
 * POR QUE EXISTE UN TIPO PARA ESTO, en vez de pasar `Date` por ahi.
 *
 * La jornada laboral se expresa en minutos desde medianoche (RN-02, RNF-08) y
 * las citas se guardan en `timestamptz`. Convertir de lo uno a lo otro es la
 * operacion mas facil de equivocar de toda la fase: `new Date('2026-10-12')` da
 * medianoche UTC, que en La Paz es el dia ANTERIOR a las 20:00. Si esa
 * conversion se hace a mano en cada sitio, basta un descuido para que la rejilla
 * oferte huecos del dia equivocado, y el sintoma —un hueco de mas o de menos en
 * el borde— es de los que pasan una revision.
 *
 * Asi que la conversion vive AQUI, en un solo sitio, y nadie mas la hace.
 *
 * ZONA FIJA, NO CONFIGURABLE. Bolivia usa UTC-4 todo el ano: no tiene horario de
 * verano y no lo ha tenido nunca. Eso permite un desplazamiento constante en vez
 * de una libreria de zonas, y la decision se puede defender con un dato, no con
 * una preferencia. Si el consultorio abriera sede en un pais con DST, este VO es
 * el unico archivo que habria que cambiar — y entonces si haria falta `Intl` o
 * una tabla IANA, porque el desplazamiento dejaria de ser constante.
 *
 * `@db.Date` de Prisma devuelve medianoche UTC del dia natural, asi que una fila
 * de `excepciones_horario` entra por `desdePersistencia` sin tocar nada.
 */
export class FechaLocal {
  /**
   * Minutos que hay que SUMAR a la hora local para obtener UTC.
   *
   * La Paz es UTC-4, luego 09:00 local son las 13:00 UTC: +240.
   */
  static readonly DESPLAZAMIENTO_UTC_MINUTOS = 240;

  static readonly ZONA = 'America/La_Paz';

  private static readonly PATRON_ISO = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/u;

  private static readonly MS_POR_MINUTO = 60_000;

  private static readonly MS_POR_DIA = 86_400_000;

  /** Medianoche UTC del dia natural. Es la representacion canonica. */
  private constructor(private readonly medianocheUtc: number) {}

  /**
   * Desde `YYYY-MM-DD`.
   *
   * Se valida que el dia EXISTA, no solo que encaje en el patron: `2026-02-30`
   * pasa el regex y `Date.UTC` lo normaliza silenciosamente a marzo. Un dia que
   * el cliente no pidio no puede aparecer en la respuesta.
   */
  static desdeIso(texto: string): FechaLocal {
    const coincidencia = FechaLocal.PATRON_ISO.exec(texto.trim());

    if (coincidencia === null) {
      throw new ValorInvalidoError(
        `La fecha '${texto}' no tiene el formato YYYY-MM-DD`,
      );
    }

    const anio = Number(coincidencia[1]);
    const mes = Number(coincidencia[2]);
    const dia = Number(coincidencia[3]);

    const medianoche = Date.UTC(anio, mes - 1, dia);
    const reconstruida = new Date(medianoche);

    if (
      reconstruida.getUTCFullYear() !== anio ||
      reconstruida.getUTCMonth() !== mes - 1 ||
      reconstruida.getUTCDate() !== dia
    ) {
      throw new ValorInvalidoError(`La fecha '${texto}' no existe en el calendario`);
    }

    return new FechaLocal(medianoche);
  }

  /** Desde una columna `DATE`, que Prisma entrega como medianoche UTC. */
  static desdePersistencia(fecha: Date): FechaLocal {
    return new FechaLocal(
      Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate()),
    );
  }

  /**
   * El dia natural, en la zona del consultorio, al que pertenece un instante.
   *
   * Se usa para situar «ahora» en el calendario del consultorio: a las 02:00 UTC
   * del dia 13 en La Paz todavia son las 22:00 del dia 12, y la anticipacion
   * minima de RN-03 tiene que calcularse sobre el dia que ve el paciente.
   */
  static delInstante(instante: Date): FechaLocal {
    const local = new Date(
      instante.getTime() - FechaLocal.DESPLAZAMIENTO_UTC_MINUTOS * FechaLocal.MS_POR_MINUTO,
    );

    return FechaLocal.desdePersistencia(local);
  }

  /**
   * El instante real en que empieza ese minuto de este dia.
   *
   * Es la unica traduccion local -> UTC del sistema, y la que permite comparar
   * un hueco de la rejilla con el `timestamptz` de una cita.
   */
  instanteDe(minuto: MinutoDelDia): Date {
    return new Date(
      this.medianocheUtc +
        (minuto.valor + FechaLocal.DESPLAZAMIENTO_UTC_MINUTOS) *
          FechaLocal.MS_POR_MINUTO,
    );
  }

  /** Medianoche local, como instante. Inicio del dia para una consulta por rango. */
  inicioDelDia(): Date {
    return new Date(
      this.medianocheUtc +
        FechaLocal.DESPLAZAMIENTO_UTC_MINUTOS * FechaLocal.MS_POR_MINUTO,
    );
  }

  /** Medianoche local del dia siguiente. Fin EXCLUSIVO del dia. */
  finDelDia(): Date {
    return this.sumarDias(1).inicioDelDia();
  }

  sumarDias(dias: number): FechaLocal {
    return new FechaLocal(this.medianocheUtc + dias * FechaLocal.MS_POR_DIA);
  }

  /**
   * Dias naturales entre esta fecha y otra. Negativo si la otra es anterior.
   *
   * Exacto sin redondeos porque ambas son medianoche UTC y no hay DST que altere
   * la longitud de un dia.
   */
  diasHasta(otra: FechaLocal): number {
    return (otra.medianocheUtc - this.medianocheUtc) / FechaLocal.MS_POR_DIA;
  }

  esAnteriorA(otra: FechaLocal): boolean {
    return this.medianocheUtc < otra.medianocheUtc;
  }

  equals(otra: FechaLocal): boolean {
    return this.medianocheUtc === otra.medianocheUtc;
  }

  /**
   * Para `diaSemanaDe`, que lee `getUTCDay()`.
   *
   * Devuelve medianoche UTC a proposito: es lo que ese helper espera, y el mismo
   * valor que Prisma entrega para una columna `DATE`.
   */
  aFechaUtc(): Date {
    return new Date(this.medianocheUtc);
  }

  toString(): string {
    return this.aFechaUtc().toISOString().slice(0, 10);
  }
}
