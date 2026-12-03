import { Type } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  IsISO8601,
  ValidateNested,
} from 'class-validator';

export class NuevoPacientePresencialDto {
  @IsString({ message: 'Indique el nombre completo del paciente' })
  @MinLength(2, { message: 'El nombre debe tener al menos 2 caracteres' })
  @MaxLength(200, { message: 'El nombre no puede exceder 200 caracteres' })
  nombreCompleto!: string;
  @IsString({ message: 'Indique el teléfono / WhatsApp' })
  @MinLength(1, { message: 'Indique el teléfono / WhatsApp' })
  @MaxLength(20, { message: 'El teléfono no puede exceder 20 caracteres' })
  telefonoContacto!: string;
  @IsISO8601(
    { strict: true },
    { message: 'La fecha de nacimiento debe tener el formato AAAA-MM-DD' },
  )
  fechaNacimiento!: string;
}

export class PresencialDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => NuevoPacientePresencialDto)
  nuevoPaciente?: NuevoPacientePresencialDto;
  @IsIn(['VERIFICADO', 'PENDIENTE']) pago!: 'VERIFICADO' | 'PENDIENTE';
  @IsOptional() @IsIn([30, 100]) porcentaje?: 30 | 100;
  @IsOptional() @IsIn(['EFECTIVO', 'QR']) medio?: 'EFECTIVO' | 'QR';
  @IsOptional() @IsString() @MaxLength(500) nota?: string;
}
export class RevisionPagoDto {
  @IsOptional() @IsIn(['CONFIRMAR', 'MANTENER_PENDIENTE']) decision?:
    'CONFIRMAR' | 'MANTENER_PENDIENTE';
  @IsOptional() @IsString() @MaxLength(500) observacion?: string;
}
