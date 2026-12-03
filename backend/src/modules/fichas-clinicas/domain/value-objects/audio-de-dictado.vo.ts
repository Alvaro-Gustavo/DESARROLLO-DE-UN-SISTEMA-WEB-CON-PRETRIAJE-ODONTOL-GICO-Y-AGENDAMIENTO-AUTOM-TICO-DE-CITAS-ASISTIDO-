import { AudioDeDictadoInvalidoError } from '../errors/fichas-clinicas.errors';

/**
 * Que es un audio de dictado aceptable, y como se comprueba de verdad.
 *
 * MISMA LECCION QUE `ImagenDeServicio`: el `Content-Type` de una parte multipart
 * LO ELIGE EL CLIENTE. El `fileFilter` de multer solo ve esa cadena, asi que es
 * un filtro de puerta y no una garantia. La garantia es leer los primeros bytes.
 *
 * Y AQUI LA FIRMA DECIDE ALGO MAS QUE ACEPTAR O RECHAZAR: decide el tipo que se
 * le declara al proveedor. El modelo decodifica segun el MIME que recibe, y
 * reenviarle el que escribio el cliente —que puede ser `audio/mpeg` sobre unos
 * bytes WebM— produciria un fallo de decodificacion facturado. Se le envia el
 * tipo que corresponde a los bytes, nunca el declarado.
 *
 * LOS FORMATOS SON LOS QUE GRABA UN NAVEGADOR, mas MP3 para un archivo subido:
 *
 *   WEBM  Chrome, Edge y Firefox recientes graban `audio/webm;codecs=opus`.
 *   MP4   Safari graba `audio/mp4` (AAC); Chrome tambien sabe hacerlo.
 *   OGG   Firefox ha grabado historicamente `audio/ogg;codecs=opus`.
 *   MP3   no lo produce `MediaRecorder`; entra por un dictado grabado aparte.
 *
 * Verificado empiricamente el 2026-10-07 contra el modelo configurado: WebM/Opus
 * y MP4 grabados con `MediaRecorder` en Chromium se transcribieron identicos.
 *
 * SIN LIBRERIA, por el mismo motivo que en las imagenes: cuatro firmas fijas no
 * justifican `file-type`, que es ESM puro.
 */

export enum FormatoDeAudio {
  WEBM = 'WEBM',
  MP4 = 'MP4',
  OGG = 'OGG',
  MP3 = 'MP3',
}

/**
 * Tipos MIME que el cliente puede DECLARAR.
 *
 * `audio/mp3` no es un tipo registrado —el correcto es `audio/mpeg`— pero hay
 * clientes que lo envian. `audio/x-m4a` es como algunos sistemas etiquetan un
 * MP4 de solo audio. Admitirlos en la declaracion no abre nada: decide la firma.
 */
export const MIMES_DE_AUDIO_ADMITIDOS: readonly string[] = [
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/mpeg',
  'audio/mp3',
];

/** MIME canonico por formato: lo que se le declara al proveedor. */
const MIME_CANONICO: Readonly<Record<FormatoDeAudio, string>> = {
  [FormatoDeAudio.WEBM]: 'audio/webm',
  [FormatoDeAudio.MP4]: 'audio/mp4',
  [FormatoDeAudio.OGG]: 'audio/ogg',
  [FormatoDeAudio.MP3]: 'audio/mpeg',
};

/**
 * Tope de tamano: 10 MiB.
 *
 * NO ES EL LIMITE DE DURACION, y conviene no confundirlos. A la tasa de Opus que
 * usa un navegador para voz (~32-48 kbit/s), 10 MiB son mas de media hora; el
 * limite real de duracion lo pone el grabador del frontend, a 3 minutos, porque
 * el texto resultante tiene que caber en los 4000 caracteres de `/extraer`.
 *
 * Lo que este tope protege es la MEMORIA del servidor: el audio se recibe con
 * `memoryStorage`, y multer aborta la lectura en cuanto se excede, sin
 * bufferizar el resto. Tambien queda por debajo del limite de 20 MB que el
 * proveedor admite inline, incluso tras el 33 % que añade el base64.
 */
export const TAMANO_MAXIMO_AUDIO_BYTES = 10 * 1024 * 1024;

/**
 * Minimo util. Por debajo no cabe ni un segundo de voz: es una grabacion vacia
 * —el doctor pulso y solto— y gastar una llamada facturada en ella es tirarla.
 */
export const TAMANO_MINIMO_AUDIO_BYTES = 1024;

/** ¿El tipo que DECLARA el cliente esta en la lista? Sin parametros de codec. */
export const mimeDeAudioDeclaradoEsAdmisible = (
  mime: string | undefined,
): boolean => {
  if (typeof mime !== 'string') {
    return false;
  }

  return MIMES_DE_AUDIO_ADMITIDOS.includes(
    mime.split(';')[0].trim().toLowerCase(),
  );
};

/**
 * El formato REAL, leido de los primeros bytes. `null` si no es ninguno.
 *
 *   WEBM  1A 45 DF A3                 cabecera EBML (contenedor Matroska)
 *   MP4   ?? ?? ?? ?? 66 74 79 70     "ftyp" en el byte 4; los 4 primeros son
 *                                     la longitud de la caja y se SALTAN
 *   OGG   4F 67 67 53                 "OggS"
 *   MP3   49 44 33                    "ID3" (etiqueta al principio), o bien
 *         FF Ex/Fx con capa != 00     sincronia de trama MPEG sin etiqueta
 *
 * La condicion de la capa en MP3 es la sutileza del archivo. AAC en formato
 * ADTS empieza TAMBIEN por FF F1 / FF F9; lo que los distingue son los bits de
 * capa (2 y 1 del segundo byte), que en ADTS valen siempre 00. Sin esa
 * comprobacion, un AAC crudo se declararia al proveedor como MP3.
 */
export const formatoRealDeAudio = (
  bytes: Uint8Array,
): FormatoDeAudio | null => {
  const empiezaCon = (firma: readonly number[], desde = 0): boolean =>
    bytes.length >= desde + firma.length &&
    firma.every((b, i) => bytes[desde + i] === b);

  if (empiezaCon([0x1a, 0x45, 0xdf, 0xa3])) {
    return FormatoDeAudio.WEBM;
  }

  if (empiezaCon([0x66, 0x74, 0x79, 0x70], 4)) {
    return FormatoDeAudio.MP4;
  }

  if (empiezaCon([0x4f, 0x67, 0x67, 0x53])) {
    return FormatoDeAudio.OGG;
  }

  if (empiezaCon([0x49, 0x44, 0x33])) {
    return FormatoDeAudio.MP3;
  }

  if (
    bytes.length >= 2 &&
    bytes[0] === 0xff &&
    (bytes[1] & 0xe0) === 0xe0 &&
    ((bytes[1] >> 1) & 0x03) !== 0
  ) {
    return FormatoDeAudio.MP3;
  }

  return null;
};

/**
 * Un audio de dictado cuyos bytes ya se comprobaron.
 *
 * NO GUARDA NOMBRE DE ARCHIVO NI MIME DECLARADO: ninguno de los dos es una
 * propiedad del audio, y el resto del sistema no debe poder usarlos por error.
 */
export class AudioDeDictado {
  private constructor(
    readonly bytes: Uint8Array,
    readonly formato: FormatoDeAudio,
  ) {}

  static crear(bytes: Uint8Array): AudioDeDictado {
    if (bytes.length < TAMANO_MINIMO_AUDIO_BYTES) {
      throw new AudioDeDictadoInvalidoError(
        'La grabacion esta vacia o es demasiado corta para transcribirse',
      );
    }

    // Defensa en profundidad: multer ya corta en este limite, pero el value
    // object no puede depender de que lo construya siempre un controlador.
    if (bytes.length > TAMANO_MAXIMO_AUDIO_BYTES) {
      throw new AudioDeDictadoInvalidoError(
        'La grabacion supera el tamano maximo admitido',
      );
    }

    const formato = formatoRealDeAudio(bytes);
    if (formato === null) {
      throw new AudioDeDictadoInvalidoError(
        'El archivo no es un audio en un formato admitido (WebM, MP4, Ogg o MP3)',
      );
    }

    return new AudioDeDictado(bytes, formato);
  }

  /** El MIME que se le declara al proveedor, derivado de la firma. */
  get mime(): string {
    return MIME_CANONICO[this.formato];
  }
}
