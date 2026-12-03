import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

import {
  TAMANO_PAGINA_MAXIMO,
  TAMANO_PAGINA_POR_DEFECTO,
} from '../../../../shared/domain/pagina';
import { TipoMovimientoFinanciero } from '../../domain/value-objects/tipo-movimiento.vo';

/**
 * Query string del extracto del ledger.
 *
 * Los query params llegan SIEMPRE como string y el ValidationPipe global se
 * configuro con `enableImplicitConversion: false`, asi que cada campo numerico
 * lleva su @Type(() => Number) explicito: sin el, `IsInt` recibiria "2" y
 * rechazaria toda peticion con paginacion.
 *
 * NO HAY PARAMETRO DE ORDENACION, y es deliberado: un ledger se lee en orden
 * cronologico. El orden lo fija el puerto del repositorio.
 */
export class ListarTransaccionesQueryDto {
  /**
   * Opcional, como en Presupuestos.
   *
   * Administracion necesita revisar el movimiento del dia sin saber de antemano
   * de que pacientes es. Lo que acota el riesgo no es obligar el filtro, sino el
   * conjunto de roles con acceso, que en este modulo es el mas estrecho del
   * sistema: ni siquiera el odontologo entra.
   */
  @IsOptional()
  @IsUUID('4', { message: 'pacienteId debe ser un UUID valido' })
  readonly pacienteId?: string;

  @IsOptional()
  @IsUUID('4', { message: 'citaId debe ser un UUID valido' })
  readonly citaId?: string;

  /**
   * Aqui SI se usa @IsEnum, al contrario que en RegistrarMovimientoDto.
   *
   * La diferencia no es inconsistencia: filtrar por AJUSTE es una consulta
   * perfectamente legitima —"ensename todas las rectificaciones"— mientras que
   * REGISTRAR un AJUSTE por el endpoint general no lo es. El conjunto valido
   * depende de la operacion, no del enum.
   */
  @IsOptional()
  @IsEnum(TipoMovimientoFinanciero, {
    message: `tipoMovimiento debe ser uno de: ${Object.values(TipoMovimientoFinanciero).join(', ')}`,
  })
  readonly tipoMovimiento?: TipoMovimientoFinanciero;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'pagina debe ser un entero' })
  @Min(1, { message: 'pagina empieza en 1' })
  readonly pagina: number = 1;

  /**
   * El techo se declara aqui Y se vuelve a aplicar en el caso de uso, que acota
   * con Math.min. No es redundancia inutil: el caso de uso tambien se invoca
   * desde codigo que no pasa por este DTO (ASVS V13.2.2).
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
