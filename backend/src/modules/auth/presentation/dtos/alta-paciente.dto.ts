import { IsEmail, IsString, Length, Matches, MaxLength } from 'class-validator';

export class DatosPerfilPacienteDto {
  @IsString()
  @Length(1, 95)
  nombres!: string;

  @IsString()
  @Length(1, 95)
  apellidos!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fechaNacimiento!: string;

  @Matches(/^\+?[\d ()-]{7,20}$/)
  celular!: string;
}

export class RegistrarPacienteDto extends DatosPerfilPacienteDto {
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @Length(12, 128)
  password!: string;
}

export class ConfirmarRegistroDto {
  @IsString()
  @MaxLength(1024)
  token!: string;

  @IsString()
  @Length(12, 128)
  password!: string;
}
