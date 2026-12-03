import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

import { TAMANO_PAGINA_POR_DEFECTO } from '../../../../shared/domain/pagina';
import { CodigoEspecialidad } from '../../domain/value-objects/especialidad.vo';

/**
 * Query string del listado de doctores.
 *
 * Los query params llegan SIEMPRE como string, y el ValidationPipe global se
 * configuro con `enableImplicitConversion: false`. Por eso cada campo numerico
 * lleva su @Type(() => Number) explicito: sin el, `IsInt` recibiria "2" y
 * rechazaria toda peticion con paginacion.
 */
export class ListarDoctoresQueryDto {
  /** Busqueda parcial sobre especialidad y numero de colegiatura. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  readonly texto?: string;

  /**
   * Faceta: filtra por especialidad exacta del catalogo (RN-23).
   *
   * Es el filtro que RN-25 declaraba como prerrequisito: mientras la columna
   * fue texto libre, esta faceta devolvia resultados incompletos por
   * diferencias de escritura y el paciente concluia que no habia profesional
   * disponible.
   */
  @IsOptional()
  @IsEnum(CodigoEspecialidad, {
    message: `especialidad debe ser uno de: ${Object.values(CodigoEspecialidad).join(', ')}`,
  })
  readonly especialidad?: CodigoEspecialidad;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'pagina debe ser un entero' })
  @Min(1, { message: 'pagina empieza en 1' })
  readonly pagina: number = 1;

  /**
   * El techo se valida aqui ademas de en el caso de uso. Sin el,
   * `?tamanoPagina=1000000` obliga a materializar el cuadro entero en memoria y
   * serializarlo: un solo cliente tumba el proceso sin credenciales
   * (ASVS V13.2.2).
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'tamanoPagina debe ser un entero' })
  @Min(1)
  readonly tamanoPagina: number = TAMANO_PAGINA_POR_DEFECTO;
}
