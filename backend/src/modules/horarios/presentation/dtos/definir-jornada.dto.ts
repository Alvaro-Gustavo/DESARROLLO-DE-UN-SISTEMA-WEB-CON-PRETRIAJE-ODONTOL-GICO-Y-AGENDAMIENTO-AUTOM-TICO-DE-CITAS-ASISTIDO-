import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsString,
  Matches,
  ValidateNested,
} from 'class-validator';

import { DiaSemana } from '../../domain/value-objects/dia-semana.vo';

/**
 * Patron de hora admitido en el borde HTTP.
 *
 * Solo `:00` y `:30`, que es la rejilla de RN-01, y hasta `24:00` como cierre de
 * jornada. Replica lo que `MinutoDelDia` valida en el dominio: rechazar aqui da
 * un 400 barato con el campo exacto, y el value object sigue protegiendo al
 * dominio aunque se le llame desde un CLI o una carga de datos.
 */
const PATRON_HORA_EN_REJILLA = /^(?:[01]?[0-9]|2[0-4]):(?:00|30)$/u;

const MENSAJE_HORA =
  'La hora debe tener el formato HH:MM y caer en la rejilla de 30 minutos (:00 o :30)';

export class BandaDto {
  @IsEnum(DiaSemana, {
    message: `dia debe ser uno de: ${Object.values(DiaSemana).join(', ')}`,
  })
  readonly dia!: DiaSemana;

  @IsString()
  @Matches(PATRON_HORA_EN_REJILLA, { message: MENSAJE_HORA })
  readonly horaInicio!: string;

  @IsString()
  @Matches(PATRON_HORA_EN_REJILLA, { message: MENSAJE_HORA })
  readonly horaFin!: string;
}

/**
 * DTO de la definicion de jornada laboral (RN-02, RF-18).
 *
 * REEMPLAZA LA SEMANA COMPLETA. El cuerpo describe el estado final, no un
 * cambio: lo que no viene en `bandas` deja de existir. El porque esta en la nota
 * de `JornadaSemanal` — la invariante de no solapamiento es del conjunto, y un
 * reemplazo atomico es la unica forma de no dejar la semana a medias.
 *
 * Una lista VACIA es valida y significa "este profesional no atiende". No se
 * exige `ArrayNotEmpty` a proposito: es exactamente lo que hace falta al dar de
 * baja temporalmente a un odontologo, y obligar a otro endpoint para eso
 * duplicaria la operacion.
 */
export class DefinirJornadaDto {
  /**
   * Tope de tramos por peticion.
   *
   * 7 dias x 6 tramos es mas de lo que cualquier jornada real necesita —el caso
   * tipico son dos por dia, manana y tarde— y acota el coste de la validacion y
   * de la transaccion. Sin tope, una peticion con miles de bandas abriria una
   * transaccion larga sobre la tabla de horarios.
   */
  static readonly MAX_BANDAS = 42;

  @IsArray()
  @ArrayMaxSize(DefinirJornadaDto.MAX_BANDAS, {
    message: `No se admiten mas de ${DefinirJornadaDto.MAX_BANDAS} tramos en una jornada semanal`,
  })
  @ValidateNested({ each: true })
  // Necesario para que class-validator valide los objetos anidados: sin el,
  // `bandas` llega como array de objetos planos y los decoradores de BandaDto
  // no se aplican. La configuracion global usa `enableImplicitConversion: false`.
  @Type(() => BandaDto)
  readonly bandas!: BandaDto[];
}
