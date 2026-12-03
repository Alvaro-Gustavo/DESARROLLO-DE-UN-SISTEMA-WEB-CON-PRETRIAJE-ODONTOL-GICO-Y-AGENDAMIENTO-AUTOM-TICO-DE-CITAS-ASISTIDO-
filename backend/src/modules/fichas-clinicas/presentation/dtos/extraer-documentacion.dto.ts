import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * Minimo util. Por debajo no hay dictado que estructurar: "duele" no permite
 * extraer ni pieza ni estado, y gastar una llamada facturada en eso es tirar
 * dinero para devolver una propuesta vacia.
 */
const MIN_DICTADO = 20;

/**
 * Techo del dictado.
 *
 * Es mas alto que el de triaje (1000) porque aqui habla un profesional
 * describiendo una consulta completa, no un paciente describiendo una molestia.
 * Sigue siendo un techo, y por los mismos dos motivos: el coste por token es
 * real, y un texto sin limite es una via para agotar el presupuesto de la
 * clinica con una sola peticion autenticada.
 */
const MAX_DICTADO = 4000;

/**
 * DTO del dictado libre del odontologo.
 *
 * VALIDADO CON class-validator, NO CON ZOD, y la asimetria con
 * `contrato-documentacion.ts` es deliberada. Zod valida la SALIDA del modelo,
 * que llega como `unknown` y no pasa por ningun pipe. Esto es una peticion HTTP
 * como las otras 40 del sistema: la valida el ValidationPipe global, con
 * `whitelist` y `forbidNonWhitelisted`. Meter Zod aqui obligaria a montar un
 * pipe propio y dejaria el modulo con dos formas de validar entradas.
 *
 * `pacienteId` NO ESTA, y su ausencia es una decision de minimizacion (ASVS
 * V8.3.2): la extraccion no persiste nada, asi que no necesita saber de quien es
 * el dictado. El paciente se indica al CONFIRMAR, que es cuando se escribe. Si
 * viajara aqui, cada llamada al proveedor iria acompanada de la identidad del
 * paciente sin que nada lo requiriera.
 */
export class ExtraerDocumentacionDto {
  @IsString()
  @MinLength(MIN_DICTADO, {
    message: `El dictado debe tener al menos ${MIN_DICTADO} caracteres para poder estructurarse`,
  })
  @MaxLength(MAX_DICTADO, {
    message: `El dictado no puede superar los ${MAX_DICTADO} caracteres`,
  })
  readonly dictado!: string;
}
