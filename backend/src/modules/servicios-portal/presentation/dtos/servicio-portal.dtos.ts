import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';

import { LIMITES } from '../../domain/entities/servicio-portal.entity';

/**
 * DTOs del gestor de contenidos.
 *
 * `imagenUrl` NO APARECE EN NINGUNO DE LOS DOS, y es la omision que define este
 * archivo. La ruta de la imagen la decide el servidor al recibir el archivo: la
 * genera a partir de un UUID propio y una extension derivada de la firma de los
 * bytes. Si el cliente pudiera enviarla, podria apuntar la tarjeta del portal
 * —que es PUBLICO— a un dominio de terceros: un pixel de seguimiento sobre cada
 * visitante, o contenido sustituido sin tocar el sistema.
 *
 * Con `forbidNonWhitelisted` activo, enviar `imagenUrl` en el cuerpo no se
 * ignora: se rechaza con un 400. Y el CHECK `chk_servicio_imagen_es_local` lo
 * impide tambien en la columna, por si alguna via futura esquivara el DTO. Tres
 * capas para el mismo dato, porque es el unico campo de este modulo con
 * consecuencia de seguridad.
 *
 * LOS LIMITES SE IMPORTAN DE LA ENTIDAD en vez de repetirse como numeros. Son los
 * mismos que la tabla declara, y tenerlos en un solo sitio es lo que evita que un
 * DTO admita 300 caracteres en una columna de 280 — que se manifestaria como un
 * 500 por 22001 en vez de un 400 explicativo.
 */

/**
 * Normaliza un booleano que llega como texto.
 *
 * HACE FALTA PORQUE EL ALTA VIAJA COMO `multipart/form-data` cuando se envia con
 * imagen, y en multipart TODO valor es una cadena: `activo` llega como `'true'`,
 * no como `true`. Sin esta transformacion, `@IsBoolean` rechazaria el formulario
 * del panel con un 400 que no explicaria nada.
 *
 * Se aceptan solo las dos cadenas canonicas. Convertir con `Boolean(valor)`
 * seria peor que no convertir: `'false'` es una cadena no vacia, asi que
 * `Boolean('false')` da `true` — y despublicar un servicio lo publicaria.
 */
const aBooleano = ({ value }: { value: unknown }): unknown => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
};

/** Mismo caso que el booleano: en multipart, `orden` llega como `'3'`. */
const aEntero = ({ value }: { value: unknown }): unknown => {
  if (typeof value !== 'string' || value.trim() === '') return value;
  const n = Number(value);
  return Number.isInteger(n) ? n : value;
};

export class CrearServicioPortalDto {
  @IsString()
  @Length(1, LIMITES.TITULO, {
    message: `El titulo debe tener entre 1 y ${LIMITES.TITULO} caracteres`,
  })
  readonly titulo!: string;

  @IsString()
  @Length(1, LIMITES.DESCRIPCION_CORTA, {
    message: `La descripcion corta no puede exceder ${LIMITES.DESCRIPCION_CORTA} caracteres`,
  })
  readonly descripcionCorta!: string;

  @IsString()
  @Length(1, LIMITES.DESCRIPCION_LARGA, {
    message: `La descripcion larga no puede exceder ${LIMITES.DESCRIPCION_LARGA} caracteres`,
  })
  readonly descripcionLarga!: string;

  @IsOptional()
  @Transform(aEntero)
  @IsInt({ message: 'El orden debe ser un numero entero' })
  @Min(0)
  @Max(LIMITES.ORDEN)
  readonly orden?: number;

  @IsOptional()
  @Transform(aBooleano)
  @IsBoolean()
  readonly activo?: boolean;
}

/**
 * Modificacion PARCIAL. Todo opcional, y la opcionalidad es el contrato.
 *
 * NO EXTIENDE `PartialType(CrearServicioPortalDto)` de `@nestjs/mapped-types`, que
 * seria lo idiomatico. La razon es que el proyecto no tiene ese paquete y añadirlo
 * para ahorrar doce lineas traeria una dependencia mas que mantener — la misma
 * cuenta que se hizo al descartar `file-type` y `sharp`.
 */
export class ActualizarServicioPortalDto {
  @IsOptional()
  @IsString()
  @Length(1, LIMITES.TITULO)
  readonly titulo?: string;

  @IsOptional()
  @IsString()
  @Length(1, LIMITES.DESCRIPCION_CORTA)
  readonly descripcionCorta?: string;

  @IsOptional()
  @IsString()
  @Length(1, LIMITES.DESCRIPCION_LARGA)
  readonly descripcionLarga?: string;

  @IsOptional()
  @Transform(aEntero)
  @IsInt()
  @Min(0)
  @Max(LIMITES.ORDEN)
  readonly orden?: number;

  @IsOptional()
  @Transform(aBooleano)
  @IsBoolean()
  readonly activo?: boolean;
}
