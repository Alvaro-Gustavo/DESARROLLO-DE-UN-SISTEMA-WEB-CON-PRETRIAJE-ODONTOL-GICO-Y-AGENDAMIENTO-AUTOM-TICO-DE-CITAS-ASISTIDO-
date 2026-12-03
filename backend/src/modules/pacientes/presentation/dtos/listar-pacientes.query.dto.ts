import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

import {
  TAMANO_PAGINA_MAXIMO,
  TAMANO_PAGINA_POR_DEFECTO,
} from '../../../../shared/domain/pagina';

/**
 * Query string del listado.
 *
 * Los query params llegan SIEMPRE como string, y el ValidationPipe global se
 * configuro con `enableImplicitConversion: false`. Por eso cada campo numerico
 * lleva su @Type(() => Number) explicito: sin el, `IsInt` recibiria "2" y
 * rechazaria toda peticion con paginacion.
 */
export class ListarPacientesQueryDto {
  /** Busqueda parcial por nombre. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  readonly texto?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'pagina debe ser un entero' })
  @Min(1, { message: 'pagina empieza en 1' })
  readonly pagina: number = 1;

  /**
   * El techo se valida aqui ademas de en el caso de uso. Sin el,
   * `?tamanoPagina=1000000` obliga a materializar el padron entero en memoria y
   * serializarlo: un solo cliente tumba el proceso sin credenciales
   * (ASVS V13.2.2).
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'tamanoPagina debe ser un entero' })
  @Min(1)
  readonly tamanoPagina: number = TAMANO_PAGINA_POR_DEFECTO;
}

export { TAMANO_PAGINA_MAXIMO };
