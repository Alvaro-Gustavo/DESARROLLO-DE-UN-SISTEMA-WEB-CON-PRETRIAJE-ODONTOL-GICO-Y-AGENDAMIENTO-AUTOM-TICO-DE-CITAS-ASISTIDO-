import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

import { ExcepcionHorario } from '../../domain/entities/excepcion-horario.entity';

const PATRON_HORA_EN_REJILLA = /^(?:[01]?[0-9]|2[0-4]):(?:00|30)$/u;
const PATRON_FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/u;

/**
 * DTO del registro de una excepcion de calendario (RN-02).
 *
 * Las dos horas van JUNTAS o no van ninguna, y eso se impone aqui con
 * `ValidateIf` cruzado: cada una se exige si la otra esta presente. Corresponde
 * al CHECK `chk_excepcion_tramo_completo` de la base. Una sola hora no describe
 * ningun intervalo, y sin esta regla llegaria al motor como un 23514 opaco en
 * vez de un 400 que nombra el campo que falta.
 *
 * La asimetria entre cierre y apertura —una apertura SIN tramo abriria el dia
 * completo y no significa nada util— no se puede expresar con decoradores de
 * campo, porque depende de `disponible`. Vive en `ExcepcionHorario.validar`,
 * que lanza `AperturaSinTramoError`.
 */
export class RegistrarExcepcionDto {
  @IsUUID('4', { message: 'doctorId debe ser un UUID valido' })
  readonly doctorId!: string;

  @IsString()
  @Matches(PATRON_FECHA_ISO, {
    message: 'fecha debe tener el formato YYYY-MM-DD',
  })
  readonly fecha!: string;

  /**
   * `false` cierra la agenda de esa fecha; `true` la abre de forma
   * extraordinaria.
   *
   * Sin valor por defecto a proposito: cerrar y abrir un dia son operaciones de
   * consecuencias opuestas, y un defecto implicito haria que una peticion
   * incompleta eligiera una de las dos en silencio.
   */
  @IsBoolean({
    message: 'disponible es obligatorio: false cierra el dia, true lo abre',
  })
  readonly disponible!: boolean;

  @ValidateIf((dto: RegistrarExcepcionDto) => dto.horaFin !== undefined)
  @IsString({
    message: 'horaInicio es obligatoria cuando se indica horaFin',
  })
  @Matches(PATRON_HORA_EN_REJILLA, {
    message:
      'horaInicio debe tener el formato HH:MM y caer en la rejilla de 30 minutos',
  })
  readonly horaInicio?: string;

  @ValidateIf((dto: RegistrarExcepcionDto) => dto.horaInicio !== undefined)
  @IsString({
    message: 'horaFin es obligatoria cuando se indica horaInicio',
  })
  @Matches(PATRON_HORA_EN_REJILLA, {
    message:
      'horaFin debe tener el formato HH:MM y caer en la rejilla de 30 minutos',
  })
  readonly horaFin?: string;

  @IsOptional()
  @IsString()
  @MaxLength(ExcepcionHorario.MAX_MOTIVO, {
    message: `motivo no puede exceder ${ExcepcionHorario.MAX_MOTIVO} caracteres`,
  })
  readonly motivo?: string;
}
