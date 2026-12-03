import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

import {
  TAMANO_PAGINA_MAXIMO,
  TAMANO_PAGINA_POR_DEFECTO,
} from '../../../../shared/domain/pagina';

/**
 * Query string del listado del catalogo.
 *
 * Los query params llegan SIEMPRE como string y el ValidationPipe global se
 * configuro con `enableImplicitConversion: false`, asi que cada campo no textual
 * lleva su conversion explicita: sin ella, `IsInt` recibiria "2" y rechazaria
 * toda peticion con paginacion.
 */
export class ListarTiposTratamientoQueryDto {
  /**
   * Acota el listado al catalogo de un doctor concreto.
   *
   * ES SOLO UN FILTRO, NO UN CONTROL DE ACCESO, y la distincion es importante en
   * este modulo: omitirlo devuelve el catalogo de los tres odontologos, y eso es
   * correcto. Recepcion agenda con todos y necesita verlo entero. El aislamiento
   * entre catalogos es de ESCRITURA —nadie publica ni modifica en el catalogo
   * ajeno— y lo imponen los casos de uso de mutacion, no este parametro.
   */
  @IsOptional()
  @IsUUID('4', { message: 'doctorId debe ser un UUID valido' })
  readonly doctorId?: string;

  /**
   * Filtra por estado de oferta. TRES estados, no dos.
   *
   *   `?activo=true`   -> solo lo ofertable. Lo que quiere quien va a agendar.
   *   `?activo=false`  -> solo lo retirado. Como un doctor recupera algo que dio
   *                       de baja para reactivarlo, en vez de crear un duplicado.
   *   omitido          -> el catalogo completo.
   *
   * LA CONVERSION ES EXPLICITA Y ESTRICTA, no un @Type(() => Boolean). Ese
   * transformador aplicaria la veracidad de JavaScript, donde la cadena "false"
   * —que es exactamente lo que llega en `?activo=false`— es `true`. El resultado
   * seria que pedir los tratamientos retirados devuelve los activos, en silencio
   * y sin error. Aqui solo "true" y "false" se convierten; cualquier otra cosa se
   * deja intacta para que @IsBoolean la rechace con un 400 legible.
   */
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true') {
      return true;
    }
    if (value === 'false') {
      return false;
    }
    return value;
  })
  @IsBoolean({ message: 'activo debe ser true o false' })
  readonly activo?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'pagina debe ser un entero' })
  @Min(1, { message: 'pagina empieza en 1' })
  readonly pagina: number = 1;

  /**
   * El techo se declara aqui Y se vuelve a aplicar en el caso de uso, que acota
   * con Math.min. No es redundancia inutil: el caso de uso tambien se invoca
   * desde codigo que no pasa por este DTO, y es el ultimo punto donde la
   * garantia se sostiene.
   *
   * Sin techo, `?tamanoPagina=1000000` obliga al servidor a materializar la
   * tabla entera en memoria y serializarla a JSON (ASVS V13.2.2).
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'tamanoPagina debe ser un entero' })
  @Min(1)
  @Max(TAMANO_PAGINA_MAXIMO, {
    message: `tamanoPagina no puede superar ${TAMANO_PAGINA_MAXIMO}`,
  })
  readonly tamanoPagina: number = TAMANO_PAGINA_POR_DEFECTO;
}
