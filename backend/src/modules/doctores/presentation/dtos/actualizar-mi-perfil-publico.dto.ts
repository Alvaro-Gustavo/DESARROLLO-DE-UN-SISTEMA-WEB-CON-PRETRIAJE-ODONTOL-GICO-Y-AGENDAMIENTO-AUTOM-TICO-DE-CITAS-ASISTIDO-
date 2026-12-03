import { IsOptional, IsString, MaxLength } from 'class-validator';

import {
  DESCRIPCION_CORTA_MAXIMA,
  NOMBRE_PUBLICO_MAXIMO,
} from '../../domain/entities/doctor.entity';

/**
 * Cuerpo de `PATCH /doctores/mi-perfil`: el texto de la tarjeta publica.
 *
 * Ambos opcionales: se envia lo que cambia. `null` o texto vacio borra el campo
 * (la entidad lo normaliza). La foto NO viaja aqui: tiene su endpoint multipart.
 * El limite se declara en el borde y lo vuelve a aplicar la entidad.
 */
export class ActualizarMiPerfilPublicoDto {
  @IsOptional()
  @IsString({ message: 'nombrePublico debe ser texto' })
  @MaxLength(NOMBRE_PUBLICO_MAXIMO, {
    message: `nombrePublico no puede superar ${NOMBRE_PUBLICO_MAXIMO} caracteres`,
  })
  readonly nombrePublico?: string | null;

  @IsOptional()
  @IsString({ message: 'descripcionCorta debe ser texto' })
  @MaxLength(DESCRIPCION_CORTA_MAXIMA, {
    message: `descripcionCorta no puede superar ${DESCRIPCION_CORTA_MAXIMA} caracteres`,
  })
  readonly descripcionCorta?: string | null;
}
