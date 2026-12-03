import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

import {
  TAMANO_PAGINA_MAXIMO,
  TAMANO_PAGINA_POR_DEFECTO,
} from '../../../../shared/domain/pagina';
import { EstadoPresupuesto } from '../../domain/value-objects/estado-presupuesto.vo';

/**
 * Query string del listado de presupuestos.
 *
 * Los query params llegan SIEMPRE como string y el ValidationPipe global se
 * configuro con `enableImplicitConversion: false`, asi que cada campo numerico
 * lleva su @Type(() => Number) explicito: sin el, `IsInt` recibiria "2" y
 * rechazaria toda peticion con paginacion.
 */
export class ListarPresupuestosQueryDto {
  /**
   * Opcional, a diferencia del historial clinico donde era obligatorio.
   *
   * Alli el dato era el diagnostico y listar sin acotar habria sido un volcado
   * de historiales medicos. Un presupuesto es un documento comercial, y
   * recepcion necesita ver las ofertas pendientes de respuesta sin saber de
   * antemano de que paciente son.
   */
  @IsOptional()
  @IsUUID('4', { message: 'pacienteId debe ser un UUID valido' })
  readonly pacienteId?: string;

  /**
   * Filtra por el estado ALMACENADO.
   *
   * `?estado=VENCIDO` devuelve siempre una pagina vacia, y la limitacion es
   * conocida: el filtro llega al WHERE de la consulta, que solo puede mirar la
   * columna, y esa columna nunca guarda VENCIDO porque el vencimiento se deriva
   * del reloj al leer. Es el precio de haber elegido un estado derivado sobre
   * uno almacenado; a cambio, ningun presupuesto aparece como vigente cuando ya
   * caduco. Queda explicado en ListarPresupuestosUseCase.
   */
  @IsOptional()
  @IsEnum(EstadoPresupuesto, {
    message: `estado debe ser uno de: ${Object.values(EstadoPresupuesto).join(', ')}`,
  })
  readonly estado?: EstadoPresupuesto;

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
   * Sin techo, `?tamanoPagina=1000000` obliga al servidor a materializar cada
   * presupuesto CON TODAS SUS LINEAS. El coste por fila es mayor que en otros
   * listados, porque cada una arrastra su propia consulta anidada
   * (ASVS V13.2.2).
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
