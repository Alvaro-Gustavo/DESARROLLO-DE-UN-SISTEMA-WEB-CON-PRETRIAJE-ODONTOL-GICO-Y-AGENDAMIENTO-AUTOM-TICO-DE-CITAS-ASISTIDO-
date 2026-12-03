import { IsBoolean, IsEnum, IsString, MaxLength } from 'class-validator';

import { RolUsuario } from '../../domain/entities/usuario.entity';
import { PasswordPlana } from '../../domain/value-objects/password-plana.vo';

/*
  Cuerpos de las operaciones de administracion de cuentas.

  Cada DTO declara SOLO su campo: el ValidationPipe global (whitelist +
  forbidNonWhitelisted) rechaza con 400 cualquier propiedad de mas, asi que nadie
  puede colar `activo` en un cambio de rol ni `rol` en un cambio de contrasena.

  La politica de contrasena (12..128) la aplica el value object PasswordPlana en
  el caso de uso; aqui solo se acota la longitud para no hashear entradas
  enormes antes de llegar a el.
*/

const ROLES_VALIDOS = `rol debe ser uno de: ${Object.values(RolUsuario).join(', ')}`;

export class CrearUsuarioDto {
  @IsString()
  @MaxLength(254)
  readonly email!: string;

  @IsEnum(RolUsuario, { message: ROLES_VALIDOS })
  readonly rol!: RolUsuario;

  @IsString()
  @MaxLength(PasswordPlana.LONGITUD_MAXIMA)
  readonly password!: string;
}

export class CambiarRolUsuarioDto {
  @IsEnum(RolUsuario, { message: ROLES_VALIDOS })
  readonly rol!: RolUsuario;
}

export class CambiarEstadoUsuarioDto {
  @IsBoolean({ message: 'activo debe ser true o false' })
  readonly activo!: boolean;
}

export class RestablecerPasswordUsuarioDto {
  @IsString()
  @MaxLength(PasswordPlana.LONGITUD_MAXIMA)
  readonly password!: string;
}
