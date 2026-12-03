import { IsString, IsUUID, Matches } from 'class-validator';

const PATRON_FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/u;

/**
 * Query string del listado de excepciones.
 *
 * LA VENTANA ES OBLIGATORIA, no un filtro opcional, y por eso ninguno de los
 * tres campos lleva `@IsOptional`. Un listado sin acotar crecería sin limite con
 * los anos y devolveria vacaciones de hace tres ejercicios a quien esta mirando
 * la agenda de la semana que viene. Quien consulta esto siempre lo hace para un
 * periodo concreto.
 *
 * No hay paginacion, y es deliberado: la ventana ya acota el resultado, y
 * `ListarExcepcionesUseCase.MAX_DIAS_VENTANA` le pone un techo duro. Anadir
 * paginacion sobre un conjunto ya acotado seria un segundo mecanismo para el
 * mismo problema.
 */
export class ListarExcepcionesQueryDto {
  @IsUUID('4', { message: 'doctorId debe ser un UUID valido' })
  readonly doctorId!: string;

  @IsString()
  @Matches(PATRON_FECHA_ISO, {
    message: 'desde debe tener el formato YYYY-MM-DD',
  })
  readonly desde!: string;

  @IsString()
  @Matches(PATRON_FECHA_ISO, {
    message: 'hasta debe tener el formato YYYY-MM-DD',
  })
  readonly hasta!: string;
}
