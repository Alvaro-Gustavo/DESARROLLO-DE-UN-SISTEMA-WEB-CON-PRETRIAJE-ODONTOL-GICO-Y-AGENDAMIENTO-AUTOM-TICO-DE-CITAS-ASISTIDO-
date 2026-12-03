import { z } from 'zod';

import type { EsquemaHerramienta } from '../../ia/domain/ports/llm.port';

/**
 * Contrato de la salida del transcriptor de dictados por voz.
 *
 * UN SOLO CAMPO, Y AUN ASI ESQUEMA. Pedir prosa libre seria mas simple, y
 * dejaria sin distinguir una transcripcion de cualquier otra cosa que el modelo
 * decidiera decir — «no se entiende el audio», «aqui tiene la transcripcion:»,
 * un resumen en vez de lo dictado—. Con el esquema, lo que no sea el objeto
 * pactado se rechaza en la frontera como cualquier otra salida del modelo, y
 * sale como 502.
 *
 * Mismo reparto que los demas contratos del Modulo 6: una definicion Zod, de la
 * que se derivan el validador del dominio y el JSON Schema del proveedor.
 */

/**
 * Techo de la transcripcion devuelta.
 *
 * Es el DOBLE del maximo de `/extraer` (4000) a proposito. Este endpoint no
 * persiste nada y su salida la lee y recorta el propio doctor; rechazar una
 * transcripcion de 4100 caracteres le obligaria a volver a grabar —y a pagar
 * otra llamada— por un exceso que puede borrar en cinco segundos. El techo
 * existe solo para acotar una salida desbocada, no para imponer el limite de
 * la extraccion, que lo impone `/extraer` cuando le toca.
 */
export const MAX_TRANSCRIPCION = 8000;

/**
 * Tokens de salida que se le conceden al modelo.
 *
 * Unos 2000 tokens cubren holgadamente los 8000 caracteres del techo en
 * espanol, con el envoltorio JSON incluido. El limite es el freno de coste del
 * lado de la salida: el de la entrada lo ponen el tamano maximo del audio y la
 * duracion maxima del grabador.
 */
export const MAX_TOKENS_TRANSCRIPCION = 2048;

export const esquemaTranscripcion = z
  .object({
    /*
      Cadena vacia admitida: un audio de silencio es una transcripcion valida
      de nada, no un fallo del proveedor. El caso de uso decide que hacer con
      ella; rechazarla aqui la convertiria en un 502 que invita a reintentar
      algo que volveria a dar lo mismo.
    */
    transcripcion: z.string().trim().max(MAX_TRANSCRIPCION),
  })
  .strict();

export type TranscripcionExtraida = z.infer<typeof esquemaTranscripcion>;

export const HERRAMIENTA_TRANSCRIPCION: EsquemaHerramienta = {
  nombre: 'transcribir_dictado_clinico',
  descripcion:
    'Transcribe literalmente el dictado de voz de un odontologo. Es un borrador ' +
    'que el profesional revisa y corrige; no se guarda.',
  esquemaEntrada: z.toJSONSchema(esquemaTranscripcion, {
    io: 'input',
  }) as Record<string, unknown>,
};
