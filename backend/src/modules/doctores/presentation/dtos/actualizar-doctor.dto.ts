import {
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

import { CodigoEspecialidad } from '../../domain/value-objects/especialidad.vo';

/**
 * DTO del PATCH de un perfil profesional.
 *
 * Todo opcional: es la semantica de un PATCH, y un campo ausente significa "no
 * tocar". A diferencia del DTO de Pacientes NO admite `null` en ningun campo:
 * ambas columnas son NOT NULL, asi que no hay nada que limpiar.
 *
 * `usuarioId` no esta a proposito: reasignar el perfil a otra cuenta cambia
 * quien firma los tratamientos, y no puede colarse por el mismo endpoint que
 * corrige una especialidad. `forbidNonWhitelisted` lo rechaza de plano.
 *
 * `numeroColegiatura` SI esta —un administrador debe poder corregirlo—, pero
 * quien no sea SUPERADMIN recibe 403 al intentar cambiarlo. Esa regla depende
 * de quien pide y de si el valor cambia de verdad, asi que vive en
 * ActualizarDoctorUseCase y no aqui.
 */
export class ActualizarDoctorDto {
  /** RN-25: catalogo cerrado. Ver la nota de CrearDoctorDto. */
  @IsOptional()
  @IsEnum(CodigoEspecialidad, {
    message: `La especialidad debe ser uno de: ${Object.values(CodigoEspecialidad).join(', ')}`,
  })
  readonly especialidad?: CodigoEspecialidad;

  @IsOptional()
  @IsString()
  @MinLength(3, {
    message: 'El numero de colegiatura debe tener al menos 3 caracteres',
  })
  @MaxLength(50, {
    message: 'El numero de colegiatura no puede exceder 50 caracteres',
  })
  readonly numeroColegiatura?: string;
}
