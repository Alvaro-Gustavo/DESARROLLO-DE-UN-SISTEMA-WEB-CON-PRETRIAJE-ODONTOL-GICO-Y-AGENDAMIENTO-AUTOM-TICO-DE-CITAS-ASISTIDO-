import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

/**
 * Lo que recepcion anota al resolver un tramite (RN-12).
 *
 * LA COLUMNA ES NULLABLE Y AQUI SE EXIGE SEGUN LA DECISION, que es la asimetria
 * que define este value object:
 *
 *   AL RECHAZAR  es OBLIGATORIA. Un rechazo sin explicacion deja al paciente con
 *                un «no» y ninguna via de accion: no sabe si el problema fue la
 *                fecha, la agenda del odontologo o el tratamiento, asi que lo
 *                unico que puede hacer es volver a solicitar lo mismo. Y RN-12
 *                existe precisamente para que el tramite sea trazable; un
 *                rechazo sin motivo no es trazable, es un registro de que alguien
 *                dijo no.
 *
 *   AL APROBAR   es opcional. La aprobacion ya habla por si misma —hay una cita
 *                nueva con fecha y hora, apuntada en `cita_nueva_id`— asi que
 *                exigir texto obligaria a recepcion a escribir «ok» cien veces,
 *                que es como se entrena a la gente a rellenar campos sin leerlos.
 *
 * Esa asimetria NO la puede imponer la columna: un CHECK que la expresara
 * tendria que mirar el estado, y `chk_resolucion_coherente` ya ocupa ese sitio
 * con otra invariante. Aqui es una linea; en SQL seria un CHECK mas que habria
 * que razonar contra el anterior.
 *
 * El tope de 500 es el de `solicitudes_reprogramacion.observacion`, igual que el
 * del motivo. Se recorta antes de medir por la misma razon.
 */
export class ObservacionDeResolucion {
  static readonly LONGITUD_MAXIMA = 500;

  private constructor(readonly valor: string) {}

  /**
   * Observacion obligatoria: la del rechazo.
   *
   * @throws ValorInvalidoError si falta, esta vacia o excede la columna.
   */
  static exigida(crudo: unknown): ObservacionDeResolucion {
    if (typeof crudo !== 'string' || crudo.trim().length === 0) {
      throw new ValorInvalidoError(
        'Al rechazar una reprogramacion hay que indicar por que: es lo unico que ' +
          'le permite al paciente saber si puede volver a intentarlo de otra forma',
      );
    }

    return ObservacionDeResolucion.medir(crudo.trim());
  }

  /**
   * Observacion opcional: la de la aprobacion.
   *
   * DEVUELVE `undefined` PARA UNA CADENA VACIA O DE ESPACIOS, en vez de guardar
   * `''`. La columna distingue NULL de cadena vacia y la aplicacion no deberia:
   * una observacion vacia y la ausencia de observacion son el mismo hecho, y
   * tener dos representaciones del mismo hecho obliga a todo lector a comprobar
   * las dos.
   */
  static opcional(crudo: unknown): ObservacionDeResolucion | undefined {
    if (crudo === undefined || crudo === null) {
      return undefined;
    }

    if (typeof crudo !== 'string') {
      throw new ValorInvalidoError('La observacion debe ser texto');
    }

    const limpio = crudo.trim();

    return limpio.length === 0
      ? undefined
      : ObservacionDeResolucion.medir(limpio);
  }

  /** Mapea una columna existente. NO valida: la fila ya existe. */
  static desdePersistencia(valor: string): ObservacionDeResolucion {
    return new ObservacionDeResolucion(valor);
  }

  private static medir(limpio: string): ObservacionDeResolucion {
    if (limpio.length > ObservacionDeResolucion.LONGITUD_MAXIMA) {
      throw new ValorInvalidoError(
        `La observacion no puede exceder ${ObservacionDeResolucion.LONGITUD_MAXIMA} caracteres: ` +
          `recorte ${limpio.length - ObservacionDeResolucion.LONGITUD_MAXIMA}`,
      );
    }

    return new ObservacionDeResolucion(limpio);
  }
}
