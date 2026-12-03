import { Type } from 'class-transformer';
import {
  IsBoolean,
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

/** Mismo patron que en el alta, y por la misma razon. */
const PATRON_IMPORTE = /^(0|[1-9]\d*)(\.\d{1,2})?$/u;

/**
 * DTO de la actualizacion y de la baja logica de un tratamiento.
 *
 * TODOS LOS CAMPOS SON OPCIONALES porque es un PATCH, no un PUT: se envia lo que
 * cambia y lo ausente se deja como esta. Un PUT obligaria al cliente a reenviar
 * el precio para cambiar la duracion, y con ello a arrastrar un precio leido
 * hace rato que podria pisar el que otro puso mientras tanto.
 *
 * QUE NO SE PUEDA ENVIAR NADA NO ES UN CASO VALIDO: la entidad lanza
 * ActualizacionVaciaError si no llega ningun campo. No se valida aqui con un
 * decorador porque class-validator no expresa bien "al menos uno de estos"; se
 * valida en el dominio, que es donde la regla tiene sentido.
 *
 * `doctorId` NO ESTA, y aqui la ausencia es aun mas critica que en el alta:
 * aceptarlo permitiria mover una linea del catalogo —con sus citas y
 * presupuestos historicos colgando— de un odontologo a otro con un PATCH.
 * `forbidNonWhitelisted` lo rechaza con un 400 si alguien lo intenta.
 */
export class ActualizarTipoTratamientoDto {
  @IsOptional()
  @IsString({ message: 'nombre debe ser una cadena de texto' })
  @MinLength(NombreTratamiento.LONGITUD_MINIMA, {
    message: `nombre debe tener al menos ${NombreTratamiento.LONGITUD_MINIMA} caracteres`,
  })
  @MaxLength(NombreTratamiento.LONGITUD_MAXIMA, {
    message: `nombre no puede superar ${NombreTratamiento.LONGITUD_MAXIMA} caracteres`,
  })
  readonly nombre?: string;

  @IsOptional()
  @IsString({
    message: 'precioBase debe enviarse como cadena, p. ej. "150.00"',
  })
  @Matches(PATRON_IMPORTE, {
    message:
      'precioBase debe ser un importe con dos decimales como maximo y punto ' +
      'como separador, por ejemplo "150.00". No se admiten numeros JSON, comas ' +
      'ni notacion cientifica.',
  })
  readonly precioBase?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'duracionMinutos debe ser un entero' })
  @Min(DuracionTratamiento.MINIMO_MINUTOS, {
    message: `duracionMinutos no puede ser menor que ${DuracionTratamiento.MINIMO_MINUTOS}`,
  })
  @Max(DuracionTratamiento.MAXIMO_MINUTOS, {
    message: `duracionMinutos no puede superar ${DuracionTratamiento.MAXIMO_MINUTOS} (una jornada)`,
  })
  readonly duracionMinutos?: number;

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

  /**
   * El flag de baja logica. ESTE CAMPO SUSTITUYE AL DELETE del recurso.
   *
   * `false` retira el tratamiento de la oferta conservando su historia; `true` lo
   * devuelve a ella. No hay borrado fisico: citas y presupuestos ya emitidos lo
   * referencian con ON DELETE RESTRICT, de modo que un DELETE funcionaria solo
   * mientras el tratamiento no se hubiera usado nunca — la peor garantia posible.
   *
   * SIN @Type(() => Boolean), y es deliberado: ese transformador aplica la
   * veracidad de JavaScript, con lo que la cadena "false" se convertiria en
   * `true` y una peticion para RETIRAR un tratamiento acabaria activandolo. Al
   * exigir un booleano JSON de verdad, `"false"` se rechaza con un 400 claro en
   * vez de hacer lo contrario de lo que se pidio en silencio.
   */
  @IsOptional()
  @IsBoolean({
    message:
      'activo debe ser un booleano JSON (true o false), no una cadena entre comillas',
  })
  readonly activo?: boolean;
}
