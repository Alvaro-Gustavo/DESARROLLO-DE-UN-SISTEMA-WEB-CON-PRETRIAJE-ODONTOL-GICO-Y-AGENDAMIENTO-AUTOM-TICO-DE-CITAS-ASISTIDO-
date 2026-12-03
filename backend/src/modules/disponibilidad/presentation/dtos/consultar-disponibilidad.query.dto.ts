import { Type } from 'class-transformer';
import {
  IsInt,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';

const PATRON_FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/u;

/**
 * Duracion maxima consultable.
 *
 * Es la misma que `RangoHorario.DURACION_MAXIMA_MINUTOS` del modulo de Citas
 * (480, una jornada). No se importa esa constante a proposito: traerla aqui
 * acoplaria la presentacion de este modulo al dominio de otro para ahorrar un
 * numero. Si cambiara alla, lo que debe fallar es la prueba E2E que compara
 * ambas, no la compilacion.
 */
const DURACION_MAXIMA = 480;

/**
 * Query string de la consulta de disponibilidad.
 *
 * `desde` y `hasta` son FECHAS NATURALES (`YYYY-MM-DD`), no instantes ISO, y la
 * diferencia es de fondo: el paciente elige un dia del calendario del
 * consultorio, no un momento en UTC. Aceptar aqui un instante con zona obligaria
 * a decidir a que dia local pertenece —y esa decision ya la toma `FechaLocal`,
 * que es el unico sitio del sistema donde se convierte entre local y UTC.
 *
 * `duracionMinutos` SI es opcional: sin ella se asume un bloque de 30 min, que
 * muestra todos los inicios posibles. Cuando el frontend ya sabe el tratamiento,
 * la envia y la rejilla descarta los inicios donde no cabria.
 *
 * No admite duraciones no alineadas como invalidas: un tratamiento de 45 min es
 * perfectamente legitimo y RN-01 dice como tratarlo —ocupa 2 bloques, redondeando
 * hacia arriba—. Rechazarlo obligaria al cliente a hacer ese redondeo, que es
 * precisamente la regla de negocio que no debe vivir en el cliente.
 */
export class ConsultarDisponibilidadQueryDto {
  /** Solo recepción puede consultar el mostrador con pago ya verificado. */
  @IsOptional()
  @IsIn(['PRESENCIAL'])
  readonly modalidad?: 'PRESENCIAL';

  @IsUUID('4', { message: 'doctorId debe ser un UUID valido' })
  readonly doctorId!: string;

  @IsString()
  @Matches(PATRON_FECHA_ISO, {
    message: 'desde debe tener el formato YYYY-MM-DD',
  })
  readonly desde!: string;

  @IsString()
  @Matches(PATRON_FECHA_ISO, {
    message: 'hasta debe tener el formato YYYY-MM-DD',
  })
  readonly hasta!: string;

  /**
   * `@Type` es obligatorio: la query string siempre llega como texto y
   * `enableImplicitConversion` esta DESACTIVADO en el ValidationPipe global, asi
   * que sin esta conversion explicita `@IsInt` rechazaria `"45"`.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'duracionMinutos debe ser un numero entero de minutos' })
  @Min(1, { message: 'duracionMinutos debe ser al menos 1' })
  @Max(DURACION_MAXIMA, {
    message: `duracionMinutos no puede superar ${DURACION_MAXIMA}`,
  })
  readonly duracionMinutos?: number;
}
