import { IsEnum, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

import { CodigoEspecialidad } from '../../domain/value-objects/especialidad.vo';

/**
 * DTO del alta de doctor.
 *
 * Los limites replican los de los value objects. No es duplicacion ociosa: este
 * rechaza en el borde HTTP con un 400 barato y un mensaje por campo, aquellos
 * protegen el dominio aunque se le llame desde un CLI o un job.
 *
 * Ningun campo es opcional: en `doctores` tanto `especialidad` como
 * `numero_colegiatura` son NOT NULL, a diferencia del telefono de un paciente.
 */
export class CrearDoctorDto {
  @IsUUID('4', { message: 'usuarioId debe ser un UUID valido' })
  readonly usuarioId!: string;

  /**
   * RN-25: catalogo cerrado. El contrato de la API es el CODIGO
   * ('ODONTOLOGIA_GENERAL'), no la etiqueta legible, de modo que la
   * presentacion pueda traducirse sin romper a ningun cliente.
   *
   * Antes eran 3..100 caracteres de texto libre, y por eso se podia dar de alta
   * a un doctor con la especialidad "asdf".
   */
  @IsEnum(CodigoEspecialidad, {
    message: `La especialidad debe ser uno de: ${Object.values(CodigoEspecialidad).join(', ')}`,
  })
  readonly especialidad!: CodigoEspecialidad;

  @IsString()
  @MinLength(3, {
    message: 'El numero de colegiatura debe tener al menos 3 caracteres',
  })
  @MaxLength(50, {
    message: 'El numero de colegiatura no puede exceder 50 caracteres',
  })
  readonly numeroColegiatura!: string;
}
