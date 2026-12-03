import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

import {
  TAMANO_PAGINA_MAXIMO,
  TAMANO_PAGINA_POR_DEFECTO,
} from '../../../../shared/domain/pagina';

/**
 * Query string del historial clinico.
 *
 * Los query params llegan SIEMPRE como string y el ValidationPipe global se
 * configuro con `enableImplicitConversion: false`, asi que cada campo numerico
 * lleva su @Type(() => Number) explicito: sin el, `IsInt` recibiria "2" y
 * rechazaria toda peticion con paginacion.
 *
 * `pacienteId` ES OBLIGATORIO, a diferencia de los filtros de la agenda, que
 * eran todos opcionales. No existe ningun caso legitimo de listar fichas
 * clinicas sin acotar por paciente: seria un volcado del historial medico de
 * toda la clinica. El puerto del repositorio lo exige tambien en su firma, de
 * modo que esa consulta no es expresable en ninguna capa.
 */
export class ListarHistorialQueryDto {
  @IsUUID('4', { message: 'pacienteId debe ser un UUID valido' })
  readonly pacienteId!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'pagina debe ser un entero' })
  @Min(1, { message: 'pagina empieza en 1' })
  readonly pagina: number = 1;

  /**
   * El techo se declara aqui Y se vuelve a aplicar en el caso de uso, que acota
   * con Math.min. No es redundancia inutil: el caso de uso tambien se invoca
   * desde tests y desde codigo que no pasa por este DTO, y es el ultimo punto
   * donde la garantia se sostiene.
   *
   * Sin techo, `?tamanoPagina=1000000` obliga al servidor a DESCIFRAR y
   * serializar el historial entero. Aqui el coste por fila es mayor que en
   * cualquier otro listado del sistema, porque cada una exige una operacion
   * criptografica (ASVS V13.2.2).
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
