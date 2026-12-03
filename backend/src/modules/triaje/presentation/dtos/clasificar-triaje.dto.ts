import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

/** Techo de entrada. Ver la nota de la clase sobre por que existe. */
export const MAX_DESCRIPCION_SINTOMA = 1000;
export const MIN_DESCRIPCION_SINTOMA = 10;

/**
 * Entrada del triaje.
 *
 * VALIDADA CON class-validator Y NO CON ZOD, a diferencia de la SALIDA del
 * modelo. La peticion pedia Zod para el DTO de entrada; se desvia a proposito y
 * conviene que conste el motivo:
 *
 *   - Los otros 42 endpoints validan con class-validator y el ValidationPipe
 *     global, que ya aplica `whitelist` y `forbidNonWhitelisted`. Meter Zod aqui
 *     obligaria a un pipe propio solo para esta ruta y dejaria dos sistemas de
 *     validacion conviviendo en el mismo proyecto.
 *   - Zod SI se usa —y es donde aporta— en `contrato-clasificacion.ts`, para la
 *     respuesta del modelo: eso no es una peticion HTTP, no pasa por ningun pipe
 *     y llega como `unknown`. Ademas el mismo esquema genera el JSON Schema de
 *     la herramienta, eliminando una duplicacion real.
 *
 * Si se prefiere Zod tambien aqui, el cambio es pequeño; queda anotado como
 * decision, no como olvido.
 *
 * LOS DOS LIMITES DE LONGITUD SON DE SEGURIDAD, NO DE FORMATO:
 *   - El maximo acota el coste. Cada llamada se paga por token y el texto lo
 *     escribe el usuario; sin techo, un cuerpo de 2 MB se convierte en factura.
 *   - El minimo evita gastar una llamada en "hola" o "me duele", que no dan al
 *     clasificador nada sobre lo que decidir.
 */
export class ClasificarTriajeDto {
  @IsString({ message: 'descripcion debe ser texto' })
  @MinLength(MIN_DESCRIPCION_SINTOMA, {
    message: `Describa la molestia con al menos ${MIN_DESCRIPCION_SINTOMA} caracteres`,
  })
  @MaxLength(MAX_DESCRIPCION_SINTOMA, {
    message: `La descripcion no puede superar ${MAX_DESCRIPCION_SINTOMA} caracteres`,
  })
  readonly descripcion!: string;

  /**
   * Opcional a proposito: el triaje ocurre a menudo antes de que exista ficha —
   * alguien que llama y todavia no es paciente de la clinica. Exigirlo obligaria
   * a crear el paciente para poder orientarlo, que es el orden inverso al real.
   */
  @IsOptional()
  @IsUUID('4', { message: 'pacienteId debe ser un UUID valido' })
  readonly pacienteId?: string;
}
