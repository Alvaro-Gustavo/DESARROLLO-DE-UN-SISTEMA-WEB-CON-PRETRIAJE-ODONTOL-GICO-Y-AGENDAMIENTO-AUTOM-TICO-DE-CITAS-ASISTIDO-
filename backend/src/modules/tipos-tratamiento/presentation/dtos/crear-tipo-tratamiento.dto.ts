import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

import { DESCRIPCION_TRATAMIENTO_MAXIMA } from '../../domain/entities/tipo-tratamiento.entity';

import { DuracionTratamiento } from '../../domain/value-objects/duracion-tratamiento.vo';
import { NombreTratamiento } from '../../domain/value-objects/nombre-tratamiento.vo';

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

/**
 * DTO del alta de un tratamiento en el catalogo.
 *
 * `doctorId` NO ESTA, y es la omision mas importante del modulo: lo resuelve el
 * caso de uso desde el token. Si el cliente pudiera enviarlo, cualquier
 * odontologo podria publicar tratamientos y precios en el catalogo de un colega.
 * `forbidNonWhitelisted` lo rechaza de plano si llega, con un 400 explicito en
 * vez de ignorarlo en silencio.
 *
 * `activo` TAMPOCO ESTA: todo tratamiento nace ofertable por el DEFAULT de la
 * columna. Crear uno ya retirado no significa nada. Se retira con el PATCH.
 */
export class CrearTipoTratamientoDto {
  /**
   * Los limites se reenuncian aqui desde el value object en vez de copiarse a
   * mano: si manana cambia `LONGITUD_MAXIMA`, el DTO cambia con el. Es la
   * leccion que dejo la notacion FDI en Fichas Clinicas, donde una regla
   * reenunciada de forma simplificada acabo divergiendo de la real.
   *
   * OJO CON LA LONGITUD: el DTO valida la cadena EN CRUDO y el value object la
   * valida YA NORMALIZADA (recortada y con los espacios colapsados). Por eso el
   * minimo se comprueba de verdad en el VO —"  a  " pasa el @MinLength(3) del
   * DTO y falla en el dominio, que es lo correcto—, y este @MinLength solo
   * atrapa el caso obvio antes de llegar alli.
   */
  @IsString({ message: 'nombre debe ser una cadena de texto' })
  @MinLength(NombreTratamiento.LONGITUD_MINIMA, {
    message: `nombre debe tener al menos ${NombreTratamiento.LONGITUD_MINIMA} caracteres`,
  })
  @MaxLength(NombreTratamiento.LONGITUD_MAXIMA, {
    message: `nombre no puede superar ${NombreTratamiento.LONGITUD_MAXIMA} caracteres`,
  })
  readonly nombre!: string;

  /**
   * SE EXIGE UNA CADENA, NO UN NUMERO.
   *
   * Si el importe llegara como numero JSON, `JSON.parse` ya lo habria convertido
   * a flotante IEEE 754 antes de que ninguna validacion pudiera opinar. A partir
   * de ahi el dano esta hecho. Recibiendolo como texto, los digitos que escribio
   * el cliente llegan intactos hasta `Dinero`, que los pasa a centavos enteros.
   *
   * Importa especialmente aqui: este precio es el que despues se copia en las
   * lineas de un presupuesto, donde la suma tiene que cuadrar al centavo.
   */
  @IsString({
    message: 'precioBase debe enviarse como cadena, p. ej. "150.00"',
  })
  @Matches(PATRON_IMPORTE, {
    message:
      'precioBase debe ser un importe con dos decimales como maximo y punto ' +
      'como separador, por ejemplo "150.00". No se admiten numeros JSON, comas ' +
      'ni notacion cientifica.',
  })
  readonly precioBase!: string;

  /**
   * El ValidationPipe global se configuro con `enableImplicitConversion: false`,
   * asi que el @Type(() => Number) es obligatorio aunque el cuerpo sea JSON: sin
   * el, un `duracionMinutos` que llegue como cadena desde un formulario fallaria
   * el @IsInt en vez de convertirse.
   */
  @Type(() => Number)
  @IsInt({ message: 'duracionMinutos debe ser un entero' })
  @Min(DuracionTratamiento.MINIMO_MINUTOS, {
    message: `duracionMinutos no puede ser menor que ${DuracionTratamiento.MINIMO_MINUTOS}`,
  })
  @Max(DuracionTratamiento.MAXIMO_MINUTOS, {
    message: `duracionMinutos no puede superar ${DuracionTratamiento.MAXIMO_MINUTOS} (una jornada)`,
  })
  readonly duracionMinutos!: number;

  /**
   * Lo que el paciente lee en «Ver detalles» al reservar. Opcional; en la
   * edicion, `null` o texto vacio la borra.
   */
  @IsOptional()
  @IsString({ message: 'descripcion debe ser texto' })
  @MaxLength(DESCRIPCION_TRATAMIENTO_MAXIMA, {
    message: `descripcion no puede superar ${DESCRIPCION_TRATAMIENTO_MAXIMA} caracteres`,
  })
  readonly descripcion?: string | null;
}
