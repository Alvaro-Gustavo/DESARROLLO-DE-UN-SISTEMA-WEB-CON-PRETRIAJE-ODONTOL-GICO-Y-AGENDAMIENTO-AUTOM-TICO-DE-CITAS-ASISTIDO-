import { Transform, Type } from 'class-transformer';
import {
  IsISO8601,
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

/**
 * DTO del alta de paciente.
 *
 * Los limites replican los de los value objects. No es duplicacion ociosa: este
 * rechaza en el borde HTTP con un 400 barato y un mensaje por campo, aquellos
 * protegen el dominio aunque se le llame desde un CLI o un job.
 *
 * El ValidationPipe global descarta y rechaza cualquier propiedad no declarada
 * aqui (whitelist + forbidNonWhitelisted), asi que un cliente no puede colar
 * `id` ni `creadoEn` para forzar valores que decide la base.
 */
export class CrearPacienteDto {
  @IsOptional()
  @IsBoolean()
  readonly registroPresencial?: boolean;
  @Transform(({ value, obj }) =>
    obj.registroPresencial === true &&
    (value === null || (typeof value === 'string' && value.trim() === ''))
      ? undefined
      : value,
  )
  @ValidateIf(
    (objeto) =>
      objeto.registroPresencial !== true || objeto.usuarioId !== undefined,
  )
  @IsUUID('4', { message: 'usuarioId debe ser un UUID valido' })
  readonly usuarioId?: string;

  @IsString()
  @MinLength(2, { message: 'El nombre debe tener al menos 2 caracteres' })
  @MaxLength(200, { message: 'El nombre no puede exceder 200 caracteres' })
  readonly nombreCompleto!: string;

  @IsISO8601(
    { strict: true },
    { message: 'La fecha de nacimiento debe tener el formato AAAA-MM-DD' },
  )
  readonly fechaNacimiento!: string;

  /**
   * Opcional y anulable. `null` es un valor legitimo —el paciente no dio
   * telefono— y por eso se admite explicitamente con ValidateIf en vez de
   * IsOptional a secas: IsOptional trata null y undefined igual, y aqui el
   * cliente debe poder enviar null de forma deliberada.
   */
  @ValidateIf((_objeto, valor) => valor !== null)
  @IsOptional()
  @IsString()
  @MaxLength(20, { message: 'El telefono no puede exceder 20 caracteres' })
  @Type(() => String)
  readonly telefonoContacto?: string | null;
}
