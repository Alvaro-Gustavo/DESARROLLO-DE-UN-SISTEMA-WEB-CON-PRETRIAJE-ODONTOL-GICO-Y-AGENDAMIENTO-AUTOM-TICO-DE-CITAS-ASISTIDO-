import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

/**
 * Minimo util. Por debajo no hay pregunta que responder y se gastaria una
 * llamada facturada para devolver una negativa.
 */
const MIN_PREGUNTA = 10;

/**
 * Techo de la pregunta. Mas corto que el dictado del odontologo (4000) porque
 * esto es una consulta de mostrador, no una descripcion clinica: quien pregunta
 * "¿cuanto cuesta una limpieza?" no necesita mas.
 */
const MAX_PREGUNTA = 500;

/**
 * DTO de la consulta a la FAQ de tratamientos.
 *
 * `doctorId` ES OPCIONAL PERO CASI SIEMPRE OBLIGATORIO, y la distincion importa:
 * solo puede omitirlo un ODONTOLOGO, que entonces pregunta por su propio
 * catalogo. Recepcion y administracion tienen que decir de quien, porque no
 * existe un catalogo "de la clinica" — ver DoctorDelCatalogoNoIndicadoError.
 *
 * Esa regla NO se puede expresar con class-validator, que valida campos sueltos
 * sin saber quien hace la peticion, asi que vive en el caso de uso. Dejarla aqui
 * a medias —marcandolo obligatorio— habria roto el caso del odontologo.
 */
export class ConsultarFaqDto {
  @IsString()
  @MinLength(MIN_PREGUNTA, {
    message: `La pregunta debe tener al menos ${MIN_PREGUNTA} caracteres`,
  })
  @MaxLength(MAX_PREGUNTA, {
    message: `La pregunta no puede superar los ${MAX_PREGUNTA} caracteres`,
  })
  readonly pregunta!: string;

  @IsOptional()
  @IsUUID('4', { message: 'doctorId debe ser un UUID valido' })
  readonly doctorId?: string;
}
