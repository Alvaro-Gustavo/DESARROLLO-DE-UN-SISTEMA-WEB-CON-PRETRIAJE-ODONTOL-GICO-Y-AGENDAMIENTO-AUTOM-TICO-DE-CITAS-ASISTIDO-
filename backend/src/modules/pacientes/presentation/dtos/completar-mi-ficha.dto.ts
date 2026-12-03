import { Type } from 'class-transformer';
import {
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

/**
 * Cuerpo de `POST /pacientes/mi-ficha`: el paciente que entro con Google
 * completa su propia ficha.
 *
 * Los mismos limites que el alta de recepcion (`CrearPacienteDto`), SIN
 * `usuarioId`: la ficha es siempre la del titular del token.
 */
export class CompletarMiFichaDto {
  @IsString()
  @MinLength(2, { message: 'El nombre debe tener al menos 2 caracteres' })
  @MaxLength(200, { message: 'El nombre no puede exceder 200 caracteres' })
  readonly nombreCompleto!: string;

  @IsISO8601(
    { strict: true },
    { message: 'La fecha de nacimiento debe tener el formato AAAA-MM-DD' },
  )
  readonly fechaNacimiento!: string;

  @ValidateIf((_objeto, valor) => valor !== null)
  @IsOptional()
  @IsString()
  @MaxLength(20, { message: 'El telefono no puede exceder 20 caracteres' })
  @Type(() => String)
  readonly telefonoContacto?: string | null;
}
