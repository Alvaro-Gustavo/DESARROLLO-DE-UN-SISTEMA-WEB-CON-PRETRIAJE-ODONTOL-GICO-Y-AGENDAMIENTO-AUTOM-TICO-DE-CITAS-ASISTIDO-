import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * DTO del body de login. Nunca se confia en el input crudo: el ValidationPipe
 * global rechaza cualquier propiedad no declarada aqui (whitelist +
 * forbidNonWhitelisted) antes de que el controlador vea nada.
 *
 * Los limites de longitud replican los del value object PasswordPlana. No es
 * duplicacion ociosa: este rechaza en el borde HTTP con un 400 barato, aquel
 * protege el dominio aunque se le llame desde otro sitio (un CLI, un job).
 */
export class LoginDto {
  @IsEmail({}, { message: 'El email no tiene un formato valido' })
  @MaxLength(254, { message: 'El email es demasiado largo' })
  readonly email!: string;

  @IsString()
  @MinLength(12, { message: 'La contrasena debe tener al menos 12 caracteres' })
  @MaxLength(128, { message: 'La contrasena es demasiado larga' })
  readonly password!: string;
}
