import { Type } from 'class-transformer';
import {
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';

import { TAMANO_PAGINA_POR_DEFECTO } from '../../../../shared/domain/pagina';

/**
 * Query string de la agenda.
 *
 * Los query params llegan SIEMPRE como string, y el ValidationPipe global se
 * configuro con `enableImplicitConversion: false`. Por eso cada campo numerico
 * lleva su @Type(() => Number) explicito: sin el, `IsInt` recibiria "2" y
 * rechazaria toda peticion con paginacion.
 */
export class ListarCitasQueryDto {
  @IsOptional()
  @IsUUID('4', { message: 'doctorId debe ser un UUID valido' })
  readonly doctorId?: string;

  @IsOptional()
  @IsUUID('4', { message: 'pacienteId debe ser un UUID valido' })
  readonly pacienteId?: string;

  /**
   * Sin `@IsEnum`: la validacion contra el enum del dominio la hace el caso de
   * uso, que ademas devuelve el listado de valores validos en el mensaje.
   * Duplicarla aqui obligaria a importar el enum del dominio en presentacion y
   * a mantener dos mensajes de error para la misma regla.
   */
  @IsOptional()
  @IsString()
  readonly estado?: string;

  /** Inicio de la ventana. Se filtra por SOLAPAMIENTO, no por igualdad. */
  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'desde debe ser una fecha ISO 8601' })
  readonly desde?: string;

  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'hasta debe ser una fecha ISO 8601' })
  readonly hasta?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'pagina debe ser un entero' })
  @Min(1, { message: 'pagina empieza en 1' })
  readonly pagina: number = 1;

  /**
   * El techo se valida aqui ademas de en el caso de uso. Sin el,
   * `?tamanoPagina=1000000` obliga a materializar la agenda entera en memoria y
   * serializarla: un solo cliente tumba el proceso sin credenciales
   * (ASVS V13.2.2).
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'tamanoPagina debe ser un entero' })
  @Min(1)
  readonly tamanoPagina: number = TAMANO_PAGINA_POR_DEFECTO;
}
