import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

/**
 * Por que el paciente pide mover su cita (RN-12).
 *
 * LA COLUMNA ES `NOT NULL`, asi que el motivo no es opcional, y eso es parte de
 * la regla: RN-12 exige que el tramite sea **trazable**. Una solicitud sin motivo
 * deja a recepcion llamando al paciente para preguntarle lo que ya tendria que
 * estar escrito, y es precisamente la llamada telefonica sin rastro que la tabla
 * existe para sustituir.
 *
 * EL LIMITE ALTO ES EL DE LA COLUMNA, `VARCHAR(500)`. Validarlo aqui convierte un
 * error del motor —que llegaria como 500— en un rechazo de dominio con un mensaje
 * que dice cuanto sobra. Es el mismo criterio que `ClaveIdempotencia` aplica a su
 * `VARCHAR(120)`.
 *
 * SE RECORTA ANTES DE MEDIR, igual que el `btrim` de los CHECK del portal: un
 * motivo de solo espacios esta vacio, y aceptarlo guardaria una fila que cumple
 * `NOT NULL` sin cumplir lo que `NOT NULL` pretendia.
 *
 * NO HAY LIMITE INFERIOR MAS ALLA DE «NO VACIO», y es deliberado. La tentacion
 * seria exigir, digamos, veinte caracteres para forzar una explicacion util; pero
 * «viaje» es un motivo perfectamente valido de cinco letras, y el unico efecto de
 * ese minimo seria ensenar al paciente a escribir «aaaaaaaaaaaaaaaaaaaa». Una
 * validacion que se puede satisfacer sin cumplir su proposito solo molesta a quien
 * actua de buena fe.
 */
export class MotivoDeReprogramacion {
  /** Tope de `solicitudes_reprogramacion.motivo`. */
  static readonly LONGITUD_MAXIMA = 500;

  private constructor(readonly valor: string) {}

  static crear(crudo: unknown): MotivoDeReprogramacion {
    if (typeof crudo !== 'string') {
      throw new ValorInvalidoError('El motivo de la reprogramacion es obligatorio');
    }

    const limpio = crudo.trim();

    if (limpio.length === 0) {
      throw new ValorInvalidoError(
        'Indique por que necesita mover la cita: recepcion lo necesita para coordinar con el odontologo',
      );
    }

    if (limpio.length > MotivoDeReprogramacion.LONGITUD_MAXIMA) {
      throw new ValorInvalidoError(
        `El motivo no puede exceder ${MotivoDeReprogramacion.LONGITUD_MAXIMA} caracteres: ` +
          `recorte ${limpio.length - MotivoDeReprogramacion.LONGITUD_MAXIMA}`,
      );
    }

    return new MotivoDeReprogramacion(limpio);
  }

  /** Mapea una columna existente. NO valida: la fila ya existe. */
  static desdePersistencia(valor: string): MotivoDeReprogramacion {
    return new MotivoDeReprogramacion(valor);
  }
}
