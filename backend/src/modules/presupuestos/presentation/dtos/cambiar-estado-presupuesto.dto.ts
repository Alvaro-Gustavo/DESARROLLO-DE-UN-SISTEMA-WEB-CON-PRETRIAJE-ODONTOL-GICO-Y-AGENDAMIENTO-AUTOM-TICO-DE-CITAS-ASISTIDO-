import { IsEnum } from 'class-validator';

import { EstadoPresupuesto } from '../../domain/value-objects/estado-presupuesto.vo';

/**
 * DTO del cambio de estado.
 *
 * Valida contra el enum en el DTO, no en el caso de uso, por el mismo motivo que
 * el numero de pieza en Fichas Clinicas: AllExceptionsFilter generifica el
 * mensaje de los DomainError, mientras que los del ValidationPipe viajan
 * intactos. Un estado mal escrito debe decir cuales son los validos.
 *
 * ADMITE 'VENCIDO' COMO VALOR SINTACTICO aunque ninguna transicion lleve a el.
 * Es deliberado: el enum es el contrato publico y recortarlo aqui daria un
 * mensaje de error confuso ("estado debe ser uno de: BORRADOR, ENVIADO,
 * ACEPTADO, RECHAZADO") sobre un valor que la API si devuelve al leer. Quien lo
 * intente recibe un 409 explicando que VENCIDO se deriva del reloj y no se
 * escribe, que es la informacion util.
 */
export class CambiarEstadoPresupuestoDto {
  @IsEnum(EstadoPresupuesto, {
    message: `estado debe ser uno de: ${Object.values(EstadoPresupuesto).join(', ')}`,
  })
  readonly estado!: EstadoPresupuesto;
}
