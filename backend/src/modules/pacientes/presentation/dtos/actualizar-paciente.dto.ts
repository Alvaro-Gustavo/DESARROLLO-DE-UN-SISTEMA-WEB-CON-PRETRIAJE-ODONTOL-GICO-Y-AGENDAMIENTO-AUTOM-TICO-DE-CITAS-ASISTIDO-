import {
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

/**
 * DTO del PATCH de una ficha.
 *
 * Todo opcional: es la semantica de un PATCH. Un campo ausente significa "no
 * tocar"; enviar `telefonoContacto: null` significa "borrarlo". Esa distincion
 * la conserva el caso de uso hasta la entidad — aplanarla haria que corregir
 * solo el nombre borrase el telefono del paciente.
 *
 * `usuarioId` no esta a proposito: reasignar una ficha clinica a otra cuenta no
 * puede colarse por el mismo endpoint que corrige un telefono.
 */
export class ActualizarPacienteDto {
  @IsOptional()
  @IsString()
  @MinLength(2, { message: 'El nombre debe tener al menos 2 caracteres' })
  @MaxLength(200, { message: 'El nombre no puede exceder 200 caracteres' })
  readonly nombreCompleto?: string;

  @IsOptional()
  @IsISO8601(
    { strict: true },
    { message: 'La fecha de nacimiento debe tener el formato AAAA-MM-DD' },
  )
  readonly fechaNacimiento?: string;

  @ValidateIf((_objeto, valor) => valor !== null)
  @IsOptional()
  @IsString()
  @MaxLength(20, { message: 'El telefono no puede exceder 20 caracteres' })
  readonly telefonoContacto?: string | null;
}
