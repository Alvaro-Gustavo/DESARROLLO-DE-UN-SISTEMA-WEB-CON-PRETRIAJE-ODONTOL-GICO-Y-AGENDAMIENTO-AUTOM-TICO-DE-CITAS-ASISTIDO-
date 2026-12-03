import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

import { TAMANO_PAGINA_POR_DEFECTO } from '../../../../shared/domain/pagina';
import { RolUsuario } from '../../domain/entities/usuario.entity';

/**
 * Convierte "true"/"false" del query string y deja cualquier otro valor intacto
 * para que @IsBoolean lo rechace. No se usa @Type(() => Boolean): con la
 * veracidad de JavaScript la cadena "false" es `true`, y `?activo=false`
 * devolveria justo las cuentas activas, sin error.
 */
const aBooleano = ({ value }: { value: unknown }): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

/** Query string de `GET /usuarios`. */
export class ListarUsuariosQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'pagina debe ser un entero' })
  @Min(1, { message: 'pagina empieza en 1' })
  readonly pagina: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'tamanoPagina debe ser un entero' })
  @Min(1)
  readonly tamanoPagina: number = TAMANO_PAGINA_POR_DEFECTO;

  @IsOptional()
  @IsEnum(RolUsuario, {
    message: `rol debe ser uno de: ${Object.values(RolUsuario).join(', ')}`,
  })
  readonly rol?: RolUsuario;

  @IsOptional()
  @Transform(aBooleano)
  @IsBoolean({ message: 'activo debe ser true o false' })
  readonly activo?: boolean;

  /** Fragmento del correo. Acotado para que un filtro no sea un vector de carga. */
  @IsOptional()
  @IsString()
  @MaxLength(254)
  readonly texto?: string;

  /** Solo cuentas sin perfil: alimenta el selector de cuenta al dar de alta un perfil. */
  @IsOptional()
  @Transform(aBooleano)
  @IsBoolean({ message: 'sinPerfil debe ser true o false' })
  readonly sinPerfil?: boolean;
}
