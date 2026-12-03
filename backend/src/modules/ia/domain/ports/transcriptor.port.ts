import type { EsquemaHerramienta } from './llm.port';

/**
 * Puerto hacia el modelo para convertir AUDIO en texto.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * POR QUE UN PUERTO PROPIO Y NO UN SEGUNDO METODO DE `LlmPort`
 * ────────────────────────────────────────────────────────────────────────────
 *
 * `LlmPort` hace una promesa que este puerto NO PUEDE hacer: que todo lo que
 * cruza hacia el proveedor pasa antes por `sanitizarPii`. Con texto es posible
 * —se redactan correos, telefonos y documentos—; con audio no existe nada que
 * redactar hasta que el audio ya es texto, y para eso hay que enviarlo.
 *
 * Meter la transcripcion en `LlmPort` habria debilitado su contrato para todos
 * sus consumidores: la frase «el adaptador sanitiza siempre» dejaria de ser
 * cierta y nadie lo notaria leyendo un caso de uso. Separarlo deja la excepcion
 * a la vista, en un nombre propio, y mantiene intacta la garantia del otro.
 *
 * LO QUE ESTO IMPLICA, DICHO SIN SUAVIZAR: la voz del odontologo llega al
 * proveedor tal cual. Si en el dictado nombra al paciente, ese nombre cruza la
 * frontera del sistema. Las mitigaciones son estructurales, no de redaccion:
 *
 *   - Solo el ODONTOLOGO llega a este puerto, y con un limite de tasa propio.
 *   - El audio vive en memoria durante la peticion: no se escribe en disco, no
 *     se persiste y no se registra.
 *   - La transcripcion vuelve al odontologo, NO a una tabla. Lo que se
 *     estructura despues viaja por `/extraer`, que si sanitiza.
 *
 * SALIDA ESTRUCTURADA TAMBIEN AQUI. El modelo rellena un esquema con un unico
 * campo de texto en vez de devolver prosa libre. Parece ceremonia para una
 * cadena, y no lo es: permite validar la respuesta con Zod igual que las demas
 * y distinguir una transcripcion de una negativa o de un comentario del modelo
 * sobre el audio.
 */

export const TRANSCRIPTOR_PORT = Symbol('TranscriptorPort');

export interface PeticionTranscripcion {
  /** Instrucciones. Nunca lleva datos del paciente. */
  readonly sistema: string;
  /** Bytes del audio, ya verificados por el dominio. */
  readonly audio: Uint8Array;
  /**
   * Tipo MIME DERIVADO DE LA FIRMA de los bytes, no el que declaro el cliente.
   * El proveedor decodifica segun este valor.
   */
  readonly mime: string;
  readonly herramienta: EsquemaHerramienta;
  readonly maxTokens?: number;
}

export interface RespuestaTranscripcion {
  /** Lo que el modelo puso en el esquema. Sin validar por el dominio aun. */
  readonly datos: Record<string, unknown>;
  readonly modelo: string;
}

export interface TranscriptorPort {
  transcribirAudio(
    peticion: PeticionTranscripcion,
  ): Promise<RespuestaTranscripcion>;
}
