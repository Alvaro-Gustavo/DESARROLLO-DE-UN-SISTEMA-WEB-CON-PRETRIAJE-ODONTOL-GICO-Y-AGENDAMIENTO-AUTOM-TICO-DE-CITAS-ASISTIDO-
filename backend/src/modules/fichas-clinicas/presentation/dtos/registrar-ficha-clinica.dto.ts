import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/**
 * Longitud maxima del texto clinico libre.
 *
 * Las columnas son BYTEA y TEXT, es decir, sin techo por parte del motor. Sin un
 * limite aqui, un cliente puede enviar megabytes que el servidor cifra —una
 * operacion con coste de CPU— y guarda en una tabla que NO admite borrado. El
 * dano no seria un pico de memoria puntual como en un listado sin paginar: seria
 * permanente (ASVS V13.2.2).
 *
 * 5000 caracteres son unas dos paginas de texto por campo, holgado para un
 * diagnostico y unas notas de consulta.
 */
const MAX_TEXTO_CLINICO = 5000;

/**
 * DTO del registro de un acto clinico.
 *
 * `doctorId` NO ESTA, y es la omision mas importante del archivo: lo resuelve el
 * caso de uso desde el token. Si el cliente pudiera enviarlo, cualquiera con
 * permiso de escritura podria atribuir un diagnostico a un colega que nunca vio
 * al paciente — y al ser la tabla append-only, esa atribucion falsa no se podria
 * corregir, solo contradecir con otra ficha. `forbidNonWhitelisted` lo rechaza
 * de plano si llega.
 *
 * Tampoco esta `creadoEn`: lo pone el DEFAULT now() de la columna. Dejar que el
 * cliente fechara un acto medico permitiria antedatarlo.
 *
 * Que ambos textos sean opcionales por separado no significa que puedan faltar
 * los dos: la entidad FichaClinica exige que haya al menos uno con contenido.
 * Esa regla vive en el dominio porque es una regla de negocio —una ficha vacia
 * no es un acto clinico registrado—, no un detalle del formato de la peticion.
 */
export class RegistrarFichaClinicaDto {
  @IsUUID('4', { message: 'pacienteId debe ser un UUID valido' })
  readonly pacienteId!: string;

  /**
   * Cita que origino la atencion. Opcional: `fichas_clinicas.cita_id` es
   * NULLABLE porque una urgencia atendida sin cita previa sigue siendo un acto
   * clinico que hay que registrar.
   */
  @IsOptional()
  @IsUUID('4', { message: 'citaId debe ser un UUID valido' })
  readonly citaId?: string;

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
}
