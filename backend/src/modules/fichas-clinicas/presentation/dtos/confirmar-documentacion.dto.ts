import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';

import { MAX_HALLAZGOS } from '../../domain/contrato-documentacion';
import { EstadoPieza } from '../../domain/value-objects/estado-pieza.vo';
import { PIEZAS_PERMANENTES } from '../../domain/value-objects/numero-pieza.vo';

/** Mismo techo que RegistrarFichaClinicaDto: ver su justificacion (ASVS V13.2.2). */
const MAX_TEXTO_CLINICO = 5000;

/** Mismo techo que RegistrarEstadoPiezaDto: la observacion es TEXT en claro. */
const MAX_OBSERVACION = 500;

/**
 * Un hallazgo ya revisado por el doctor.
 *
 * REPITE LAS VALIDACIONES DE RegistrarEstadoPiezaDto en vez de reutilizar la
 * clase, y conviene decir por que: aquel DTO NO tiene `fichaClinicaId` porque lo
 * toma de la ruta (`POST /fichas-clinicas/:id/piezas`), y aqui la ficha todavia
 * no existe. Son la misma forma por coincidencia, no por contrato. Lo que si se
 * comparte es la DEFINICION de las reglas: `PIEZAS_PERMANENTES` y `EstadoPieza`
 * son los mismos simbolos, no copias.
 */
export class HallazgoConfirmadoDto {
  /**
   * Se valida aqui ademas de en NumeroPieza por el motivo documentado en
   * RegistrarEstadoPiezaDto: AllExceptionsFilter sustituye el mensaje de un
   * DomainError no contemplado por un generico "Solicitud invalida", asi que el
   * texto que nombra los cuadrantes validos nunca llegaria al cliente. Los
   * errores del ValidationPipe si viajan intactos.
   *
   * Y no reintroduce H-07: `PIEZAS_PERMANENTES` se DERIVA de la misma definicion
   * que usa `NumeroPieza.crear()`. Una sola regla, consumida en dos capas.
   */
  @Type(() => Number)
  @IsInt({ message: 'numeroPieza debe ser un entero' })
  @IsIn(PIEZAS_PERMANENTES, {
    message:
      'numeroPieza debe ser una pieza dental valida en notacion FDI: ' +
      '11-18, 21-28, 31-38 o 41-48',
  })
  readonly numeroPieza!: number;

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

/**
 * DTO de la confirmacion del doctor.
 *
 * ES EL CUERPO COMPLETO DEL ACTO CLINICO, no una referencia a la propuesta. No
 * lleva ningun identificador de extraccion porque no hay ninguno: la propuesta
 * nunca se guardo. Ver la nota de cabecera de
 * ConfirmarDocumentacionClinicaUseCase sobre por que cotejar contra lo extraido
 * seria una garantia falsa.
 *
 * La consecuencia practica, dicha sin rodeos: este endpoint es equivalente en
 * autoridad a `POST /fichas-clinicas` seguido de N `POST /:id/piezas`. No
 * concede al cliente nada que no tuviera; le permite hacerlo de forma atomica,
 * que es lo que un ledger append-only necesita.
 *
 * `doctorId` no esta: sale del token. `creadoEn` tampoco: lo pone el motor.
 */
export class ConfirmarDocumentacionDto {
  @IsUUID('4', { message: 'pacienteId debe ser un UUID valido' })
  readonly pacienteId!: string;

  @IsOptional()
  @IsUUID('4', { message: 'citaId debe ser un UUID valido' })
  readonly citaId?: string;

  /**
   * Lo escribe el doctor. El extractor no puede rellenarlo: su contrato no
   * tiene este campo. Es la frontera entre transcribir y diagnosticar, y esta
   * expresada en la forma de los tipos, no solo en el prompt (ASVS V13.2.1).
   */
  @IsOptional()
  @IsString()
  @MaxLength(MAX_TEXTO_CLINICO, {
    message: `El diagnostico no puede superar los ${MAX_TEXTO_CLINICO} caracteres`,
  })
  readonly diagnostico?: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_TEXTO_CLINICO, {
    message: `Las notas no pueden superar los ${MAX_TEXTO_CLINICO} caracteres`,
  })
  readonly notas?: string;

  /**
   * Los hallazgos confirmados. Puede venir vacio: una revision sin novedades es
   * un acto clinico legitimo.
   *
   * El techo son las 32 piezas permanentes. No lo impone el rendimiento sino la
   * anatomia — mismo criterio que MAX_HALLAZGOS en el contrato del modelo, y por
   * eso se importa de alli en vez de reescribirse.
   *
   * `@Type` es obligatorio: el ValidationPipe global corre con
   * `enableImplicitConversion: false`, asi que sin el decorador los elementos
   * llegarian como objetos planos y `@ValidateNested` no validaria nada.
   */
  @IsArray()
  @ArrayMaxSize(MAX_HALLAZGOS, {
    message: `No se pueden registrar mas de ${MAX_HALLAZGOS} hallazgos: una denticion permanente tiene ${MAX_HALLAZGOS} piezas`,
  })
  @ValidateNested({ each: true })
  @Type(() => HallazgoConfirmadoDto)
  readonly hallazgos!: HallazgoConfirmadoDto[];
}
