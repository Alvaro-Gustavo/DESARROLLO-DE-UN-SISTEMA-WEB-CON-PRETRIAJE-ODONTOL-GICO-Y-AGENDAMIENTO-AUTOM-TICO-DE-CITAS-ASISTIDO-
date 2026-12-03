import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

import { PresupuestoItem } from '../../domain/entities/presupuesto-item.entity';

/**
 * Techo de lineas por presupuesto.
 *
 * No hay limite en el esquema, y sin uno aqui un cliente puede mandar cien mil
 * items en un solo POST: el servidor los valida, abre una transaccion y los
 * escribe. Un presupuesto odontologico real no pasa de unas decenas de lineas
 * (ASVS V13.2.2).
 */
const MAX_ITEMS = 100;

/**
 * Importe como cadena con dos decimales como maximo.
 *
 * Duplica a proposito el patron que ya aplica `Dinero.desdeCadenaDecimal`. No es
 * la clase de duplicacion que produjo el hallazgo H-07 —alli se REENUNCIABA una
 * regla de forma simplificada—; aqui ambas expresan exactamente lo mismo, y la
 * razon de tenerla en el DTO es que AllExceptionsFilter sustituye el mensaje de
 * un ValorInvalidoError por un generico "Solicitud invalida". Los errores del
 * ValidationPipe si viajan intactos, asi que quien escriba "150,00" con coma se
 * entera de por que le rechazan la peticion.
 *
 * `Dinero` sigue siendo la garantia: cubre a los llamantes que no pasan por DTO.
 */
const PATRON_IMPORTE = /^(0|[1-9]\d*)(\.\d{1,2})?$/u;

export class ItemPresupuestoDto {
  @IsUUID('4', { message: 'tipoTratamientoId debe ser un UUID valido' })
  readonly tipoTratamientoId!: string;

  @Type(() => Number)
  @IsInt({ message: 'cantidad debe ser un entero' })
  @Min(PresupuestoItem.CANTIDAD_MINIMA, {
    message: 'La cantidad debe ser al menos 1',
  })
  @Max(PresupuestoItem.CANTIDAD_MAXIMA, {
    message: `La cantidad no puede superar ${PresupuestoItem.CANTIDAD_MAXIMA}`,
  })
  readonly cantidad!: number;

  /**
   * SE EXIGE UNA CADENA, NO UN NUMERO, y es la decision mas importante del DTO.
   *
   * Si el importe llegara como numero JSON, `JSON.parse` ya lo habria convertido
   * a flotante IEEE 754 antes de que ninguna validacion pudiera opinar. A partir
   * de ahi el dano esta hecho: 0.1 + 0.2 no es 0.3, y la suma de las lineas deja
   * de cuadrar con el total por unos centavos que nadie sabe explicar.
   *
   * Recibiendolo como texto, los digitos que escribio el cliente llegan intactos
   * hasta `Dinero`, que los convierte a centavos enteros.
   */
  @IsString({ message: 'precioUnitario debe enviarse como cadena, p. ej. "150.00"' })
  @Matches(PATRON_IMPORTE, {
    message:
      'precioUnitario debe ser un importe con dos decimales como maximo y ' +
      'punto como separador, por ejemplo "150.00". No se admiten numeros ' +
      'JSON, comas ni notacion cientifica.',
  })
  readonly precioUnitario!: string;
}

/**
 * DTO de la emision de un presupuesto.
 *
 * `doctorId` NO esta: lo resuelve el caso de uso desde el token. Si el cliente
 * pudiera enviarlo, cualquiera con permiso de escritura podria atribuir una
 * oferta de precio a un colega que nunca la hizo. `forbidNonWhitelisted` lo
 * rechaza de plano si llega.
 *
 * `total` TAMPOCO esta, y es igual de deliberado: se calcula sumando las lineas,
 * siempre. Aceptarlo del cliente permitiria enviar un total que no cuadra con lo
 * que se cobra.
 *
 * `estado` tampoco: todo presupuesto nace BORRADOR por el DEFAULT de la columna.
 * Dejar que el cliente lo fijara permitiria crear uno ya ACEPTADO, saltandose
 * entera la maquina de estados y el control de quien registra la respuesta.
 */
export class CrearPresupuestoDto {
  @IsUUID('4', { message: 'pacienteId debe ser un UUID valido' })
  readonly pacienteId!: string;

  @IsArray()
  @ArrayMinSize(1, {
    message: 'Un presupuesto debe incluir al menos un tratamiento',
  })
  @ArrayMaxSize(MAX_ITEMS, {
    message: `Un presupuesto no puede tener mas de ${MAX_ITEMS} lineas`,
  })
  // Sin @ValidateNested + @Type, class-validator NO entra en los objetos del
  // array: aceptaria cualquier cosa dentro de `items` sin una queja.
  @ValidateNested({ each: true })
  @Type(() => ItemPresupuestoDto)
  readonly items!: ItemPresupuestoDto[];
}
