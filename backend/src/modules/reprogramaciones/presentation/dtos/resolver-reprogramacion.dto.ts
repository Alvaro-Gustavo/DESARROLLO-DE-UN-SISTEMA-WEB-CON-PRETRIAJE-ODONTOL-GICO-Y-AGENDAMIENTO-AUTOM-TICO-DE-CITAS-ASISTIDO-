import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import {
  TAMANO_PAGINA_MAXIMO,
  TAMANO_PAGINA_POR_DEFECTO,
} from '../../../../shared/domain/pagina';
import { ObservacionDeResolucion } from '../../domain/value-objects/observacion-de-resolucion.vo';

/**
 * Query de la bandeja de recepcion (`GET /reprogramaciones`).
 *
 * Cada campo numerico lleva su `@Type(() => Number)` porque el pipe global se
 * configuro con `enableImplicitConversion: false`: sin el, `IsInt` recibiria la
 * cadena "2" y rechazaria toda peticion paginada.
 *
 * NO HAY FILTRO DE ESTADO. La bandeja es, por definicion, la de lo PENDIENTE: un
 * `?estado=APROBADA` convertiria esta ruta en un historial, que es otra pantalla
 * con otras necesidades —y otras decisiones de privacidad, porque mostraria
 * quien resolvio que—. Cuando haga falta, sera su propio endpoint.
 */
export class ListarReprogramacionesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'pagina debe ser un entero' })
  @Min(1, { message: 'pagina empieza en 1' })
  readonly pagina: number = 1;

  /**
   * El techo se valida aqui ademas de en el caso de uso, por lo que dice
   * `pagina.ts`: sin el, `?tamanoPagina=1000000` obliga a materializar la tabla
   * entera en memoria (ASVS V13.2.2).
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'tamanoPagina debe ser un entero' })
  @Min(1, { message: 'tamanoPagina minimo 1' })
  @Max(TAMANO_PAGINA_MAXIMO, {
    message: `tamanoPagina maximo ${TAMANO_PAGINA_MAXIMO}`,
  })
  readonly tamanoPagina: number = TAMANO_PAGINA_POR_DEFECTO;
}

/**
 * Cuerpo de `PATCH /reprogramaciones/:id/resolucion`.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * LO QUE NO VALIDA ESTE DTO, Y POR QUE
 * ────────────────────────────────────────────────────────────────────────────
 *
 * La coherencia entre `decision` y los otros dos campos NO se comprueba aqui.
 * `class-validator` puede hacerlo con validaciones condicionales, y aun asi vive
 * en el caso de uso, porque es una regla de negocio con dos mitades:
 *
 *   aprobar   exige `fechaHoraInicio` y admite observacion opcional.
 *   rechazar  exige `observacion` y no admite franja.
 *
 * Expresarla con decoradores obligaria a repetirla en los dos sitios —el caso de
 * uso tambien se invoca sin pasar por HTTP— y a mantener dos redacciones del
 * mismo mensaje. Lo que el DTO si hace es acotar el **tipo y la forma** de cada
 * campo, que es su trabajo: una fecha que no es ISO 8601 o una decision que no
 * esta en el enum se rechazan antes de llegar al dominio.
 *
 * `fechaHoraFin` NO EXISTE EN ESTE CUERPO, y es la omision importante. La
 * duracion sale de la cita original: aceptar un fin distinto permitiria convertir
 * una limpieza de 30 min en una de 3 h al reprogramarla, sin pasar por el
 * catalogo ni por el precio. Reprogramar es mover, no renegociar. Con
 * `forbidNonWhitelisted` activo, enviarlo da un 400.
 */
export class ResolverReprogramacionDto {
  @IsIn(['APROBADA', 'RECHAZADA'], {
    message: 'decision debe ser APROBADA o RECHAZADA',
  })
  readonly decision!: string;

  /**
   * Inicio de la franja acordada con el odontologo. Solo al aprobar.
   *
   * `strict: true` rechaza fechas como «2026-02-30», que `Date` aceptaria
   * corriendolas al 2 de marzo — una cita agendada en un dia que no existe.
   */
  @IsOptional()
  @IsISO8601(
    { strict: true },
    { message: 'fechaHoraInicio debe ser una fecha ISO 8601 valida' },
  )
  readonly fechaHoraInicio?: string;

  /**
   * Nota de recepcion. Obligatoria al rechazar; el caso de uso lo impone.
   *
   * Se recorta antes de medir para que esta capa y el value object midan lo
   * mismo: `class-validator` ve la cadena cruda y el VO la recortada, asi que sin
   * el `@Transform` un texto de 500 caracteres mas un espacio seria rechazado
   * aqui y aceptado alli — el DTO mas estricto que la regla.
   */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'observacion debe ser texto' })
  @MaxLength(ObservacionDeResolucion.LONGITUD_MAXIMA, {
    message: `observacion maximo ${ObservacionDeResolucion.LONGITUD_MAXIMA} caracteres`,
  })
  readonly observacion?: string;
}
