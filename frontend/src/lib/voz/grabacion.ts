/**
 * Reglas del dictado por voz que no dependen del navegador.
 *
 * Viven aparte del componente por la misma razon que `lib/validacion/`: son
 * decisiones —que formato pedir, cuanto dejar grabar, como juntar el texto— que
 * merecen prueba propia, y dentro de un componente con `MediaRecorder` solo se
 * podrian probar montando un microfono falso.
 */

/**
 * Duracion maxima de una grabacion: 3 minutos.
 *
 * LA DECIDE EL TEXTO, NO EL AUDIO. `/extraer` admite 4000 caracteres, y a un
 * ritmo de dictado normal (~130 palabras por minuto, ~7 caracteres por palabra
 * con el espacio) eso son unos 4 minutos de voz. Tres dejan margen para que la
 * transcripcion quepa sin recortes en el caso normal.
 *
 * Al llegar al tope la grabacion SE DETIENE Y SE ENVIA, no se descarta: perder
 * tres minutos de dictado por pasarse un segundo seria un castigo
 * desproporcionado.
 */
export const DURACION_MAXIMA_SEGUNDOS = 180;

/**
 * Tope de tamano del backend (10 MiB), repetido aqui para avisar SIN enviar.
 *
 * Con Opus a la tasa de voz, tres minutos ocupan del orden de 1 MiB, asi que en
 * la practica no se alcanza; existe para que un navegador con un codec
 * inesperado reciba un mensaje claro en vez de un 413.
 */
export const TAMANO_MAXIMO_BYTES = 10 * 1024 * 1024;

/**
 * Formatos que se le piden a `MediaRecorder`, en orden de preferencia.
 *
 * Todos estan entre los que el backend admite y su firma reconoce:
 *
 *   webm/opus  Chrome, Edge y Firefox recientes. El mas ligero para voz.
 *   mp4        Safari, que no graba WebM. Chrome tambien lo admite.
 *   ogg/opus   Firefox de versiones anteriores.
 *
 * El `webm` sin codec va al final como red: algun navegador admite el
 * contenedor sin admitir que se le nombre el codec.
 */
const FORMATOS_PREFERIDOS = [
  'audio/webm;codecs=opus',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/webm',
] as const;

/**
 * El primer formato que el navegador sabe grabar, o `undefined` si ninguno.
 *
 * Recibe la comprobacion como parametro en vez de llamar a
 * `MediaRecorder.isTypeSupported` directamente, para poder probarla sin
 * navegador. `undefined` no significa «no se puede grabar»: significa «que elija
 * el navegador», y el backend decidira por la firma si lo que llego le sirve.
 */
export function elegirFormatoDeGrabacion(
  admite: (mime: string) => boolean,
): string | undefined {
  return FORMATOS_PREFERIDOS.find((formato) => admite(formato));
}

/**
 * Extension para el nombre del archivo del formulario.
 *
 * El backend la ignora —decide por los bytes— pero un nombre coherente ayuda
 * a quien inspeccione la peticion en las herramientas del navegador.
 */
export function extensionDeAudio(mime: string): string {
  const base = mime.split(';')[0].trim().toLowerCase();
  if (base === 'audio/mp4') return 'm4a';
  if (base === 'audio/ogg') return 'ogg';
  if (base === 'audio/mpeg') return 'mp3';
  return 'webm';
}

/**
 * Junta la transcripcion con lo que ya habia en el dictado.
 *
 * SE ANADE, NO SE REEMPLAZA. El odontologo puede haber tecleado una parte, o
 * dictar en dos tandas —una pieza, una pausa para explorar, otra pieza—, y
 * sustituir el texto borraria lo anterior sin aviso. Una sola separacion de
 * espacio entre los dos trozos; nada si alguno esta vacio.
 */
export function incorporarTranscripcion(actual: string, nueva: string): string {
  const previo = actual.trimEnd();
  const anadido = nueva.trim();

  if (anadido.length === 0) return actual;
  if (previo.length === 0) return anadido;
  return `${previo} ${anadido}`;
}

/** `75` → `"1:15"`. Para el contador mientras se graba. */
export function formatearDuracion(segundos: number): string {
  const total = Math.max(0, Math.floor(segundos));
  const minutos = Math.floor(total / 60);
  const resto = total % 60;
  return `${minutos}:${String(resto).padStart(2, '0')}`;
}
