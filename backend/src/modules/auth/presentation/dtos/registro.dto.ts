import {
  IsBoolean,
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class SolicitarRegistroDto {
  @IsEmail()
  @MaxLength(254)
  readonly email!: string;

  @IsBoolean()
  readonly facebook!: boolean;
}

export class ConfirmarRegistroDto {
  @IsString()
  @Matches(/^\d{10}$/u, { message: 'Introduce el código de 10 dígitos.' })
  readonly codigo!: string;

  @ValidateIf((dto: ConfirmarRegistroDto) => dto.password !== undefined)
  @IsString()
  @MinLength(12)
  @MaxLength(128)
  readonly password?: string;
}
