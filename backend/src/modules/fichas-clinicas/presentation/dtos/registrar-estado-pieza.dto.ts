import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

import { EstadoPieza } from '../../domain/value-objects/estado-pieza.vo';
import { PIEZAS_PERMANENTES } from '../../domain/value-objects/numero-pieza.vo';

/**
 * La observacion es texto libre y NO se cifra: la columna es TEXT, no BYTEA.
 *
 * Por eso el limite es mucho mas corto que el del diagnostico. No es solo una
 * cuestion de tamano: es el unico campo del odontograma que puede acabar
 * conteniendo informacion clinica sensible sin la proteccion que si tienen
 * `diagnostico_cifrado` y `notas_cifradas`. Un limite corto empuja a usarlo para
 * lo que es —"cara distal", "fractura cervical"— y no como un segundo
 * diagnostico en claro.
 *
 * Que este campo deberia estar cifrado igual que los otros dos es deuda
 * reconocida; cambiarlo exige migrar la columna a BYTEA.
 */
const MAX_OBSERVACION = 500;

/**
 * DTO de una anotacion del odontograma.
 *
 * `fichaClinicaId` NO esta en el cuerpo: viaja en la ruta
 * (`POST /fichas-clinicas/:id/piezas`), que es donde corresponde a un
 * subrecurso. Aceptarlo tambien en el cuerpo abriria la puerta a que ambos
 * valores discreparan y a discutir cual gana.
 *
 * `registradoEn` tampoco esta: lo pone el DEFAULT now(). Es lo que ordena el
 * odontograma vigente —la ultima anotacion de cada pieza gana—, asi que dejar
 * que el cliente lo fijara le permitiria colar una anotacion "mas reciente" que
 * una posterior real y alterar el estado vigente sin modificar ninguna fila.
 */
export class RegistrarEstadoPiezaDto {
  /**
   * Numero de pieza en notacion FDI.
   *
   * SE VALIDA AQUI ADEMAS DE EN EL VALUE OBJECT, y la diferencia con lo que
   * parecia obvio merece explicacion, porque el reflejo era no hacerlo.
   *
   * El motivo por el que se valida aqui es que AllExceptionsFilter sustituye el
   * mensaje de cualquier DomainError no contemplado por un generico "Solicitud
   * invalida" — decision correcta, porque esos mensajes pueden describir el
   * estado interno—. La consecuencia es que el mensaje de
   * NumeroPiezaFdiInvalidoError, que nombra los cuadrantes validos, nunca
   * llegaba al cliente: quien tecleaba 19 en vez de 18 recibia "Solicitud
   * invalida" y ninguna pista. Los errores del ValidationPipe SI viajan
   * intactos, porque son 4xx de HttpException.
   *
   * Y no reintroduce el hallazgo H-07, que es la objecion evidente. Aquel bug lo
   * causo RE-ENUNCIAR la regla de forma simplificada (`BETWEEN 11 AND 48`) en un
   * segundo sitio. Aqui no se reenuncia nada: PIEZAS_PERMANENTES se DERIVA de la
   * misma definicion que usa NumeroPieza.crear, en el mismo archivo. Hay una
   * sola regla, consumida en dos capas. Si manana se admitiera la denticion
   * temporal, ambas cambiarian a la vez.
   *
   * El value object sigue siendo la garantia: cubre a los llamantes que no pasan
   * por un DTO.
   */
  @Type(() => Number)
  @IsInt({ message: 'numeroPieza debe ser un entero' })
  @IsIn(PIEZAS_PERMANENTES, {
    message:
      'numeroPieza debe ser una pieza dental valida en notacion FDI: ' +
      '11-18, 21-28, 31-38 o 41-48',
  })
  readonly numeroPieza!: number;

  /**
   * A diferencia del filtro `estado` de la agenda de Citas, aqui SI se valida
   * contra el enum en el DTO. El motivo es que alli era un filtro opcional cuyo
   * mensaje de error generaba el caso de uso, y aqui es un campo obligatorio que
   * se escribe en un ledger: conviene que un valor invalido se rechace antes de
   * llegar a la capa de aplicacion, y con la lista de valores validos en el
   * mensaje.
   */
  @IsEnum(EstadoPieza, {
    message: `estado debe ser uno de: ${Object.values(EstadoPieza).join(', ')}`,
  })
  readonly estado!: EstadoPieza;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_OBSERVACION, {
    message: `La observacion no puede superar los ${MAX_OBSERVACION} caracteres`,
  })
  readonly observacion?: string;
}
