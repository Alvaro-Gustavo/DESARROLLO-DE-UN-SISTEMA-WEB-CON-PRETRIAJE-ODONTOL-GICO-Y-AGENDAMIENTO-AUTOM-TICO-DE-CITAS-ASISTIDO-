/**
 * Validacion del contenido del portal, como funciones puras.
 *
 * VIVE FUERA DEL COMPONENTE, igual que `jornada.ts` y `reserva.ts`, y por el
 * mismo motivo: aqui tiene pruebas y dentro de un `.tsx` no las tendria — los
 * componentes del frontend siguen sin pruebas de render.
 *
 * NO AUTORIZA NI GARANTIZA NADA. El backend valida lo mismo y su tabla lo valida
 * otra vez con cinco CHECK. Lo que esta capa aporta es el unico mensaje que el
 * usuario puede accionar: el backend rechaza con un 400 cuyo texto
 * `AllExceptionsFilter` sustituye por «Solicitud invalida», que no dice que
 * recortar.
 */

/**
 * Limites de los campos, copiados de la entidad del backend.
 *
 * SON UNA COPIA Y ESO ES UN RIESGO ASUMIDO: si alguien cambia la columna y no
 * esto, el formulario aceptaria texto que el servidor rechaza. La alternativa
 * —pedir los limites a la API— significaria una peticion mas para pintar un
 * contador de caracteres. Queda escrito aqui para que se busque en este archivo
 * el dia que el limite cambie.
 */
export const LIMITES_DEL_SERVICIO = {
  TITULO: 120,
  CORTA: 280,
  LARGA: 4000,
  ORDEN: 9999,
} as const;

export interface BorradorDeServicio {
  readonly titulo: string;
  readonly corta: string;
  readonly larga: string;
  /** Llega como cadena porque viene de un `<input type="number">`. */
  readonly orden: string;
}

/**
 * Devuelve la lista de problemas. Vacia significa que se puede enviar.
 *
 * SE DEVUELVEN TODOS LOS ERRORES, no el primero. Un formulario que corrige de
 * uno en uno obliga a tantos envios como campos mal rellenados, y cada envio es
 * un viaje al servidor que ya se sabe que va a fallar.
 *
 * SE MIDE SOBRE EL TEXTO RECORTADO, igual que el backend: un titulo que excede
 * solo por un espacio final cabe en la columna una vez recortado, y rechazarlo
 * seria pedantear sobre algo que el usuario no ve.
 */
export function validarServicio(borrador: BorradorDeServicio): string[] {
  const problemas: string[] = [];

  const campos: ReadonlyArray<[string, string, number]> = [
    ['El titulo', borrador.titulo, LIMITES_DEL_SERVICIO.TITULO],
    ['El texto de la tarjeta', borrador.corta, LIMITES_DEL_SERVICIO.CORTA],
    ['El texto completo', borrador.larga, LIMITES_DEL_SERVICIO.LARGA],
  ];

  for (const [nombre, valor, maximo] of campos) {
    const limpio = valor.trim();

    if (limpio.length === 0) {
      problemas.push(`${nombre} es obligatorio.`);
      continue;
    }

    if (limpio.length > maximo) {
      problemas.push(
        `${nombre} tiene ${limpio.length} caracteres y el maximo es ${maximo}. Recorte ${limpio.length - maximo}.`,
      );
    }
  }

  const orden = Number(borrador.orden);

  if (
    borrador.orden.trim() === '' ||
    !Number.isInteger(orden) ||
    orden < 0 ||
    orden > LIMITES_DEL_SERVICIO.ORDEN
  ) {
    problemas.push(
      `La posicion debe ser un numero entero entre 0 y ${LIMITES_DEL_SERVICIO.ORDEN}.`,
    );
  }

  return problemas;
}

/**
 * Tipos de archivo que el backend acepta, para el atributo `accept` del input.
 *
 * EL `accept` ES UNA COMODIDAD DEL SELECTOR, NO UNA VALIDACION. Filtra lo que el
 * dialogo del sistema muestra por omision, y el usuario puede cambiarlo a «todos
 * los archivos» con un clic. Quien valida de verdad es el servidor, leyendo los
 * PRIMEROS BYTES del archivo: el tipo que declara el navegador tambien es
 * manipulable.
 */
export const TIPOS_ACEPTADOS = 'image/png,image/jpeg,image/webp';

/** Tope del backend: 2 MiB. Se comprueba antes de subir para no gastar el viaje. */
export const TAMANO_MAXIMO_BYTES = 2 * 1024 * 1024;

/**
 * ¿Merece la pena intentar subir este archivo?
 *
 * Comprueba solo lo que el navegador puede saber sin leer el contenido: que haya
 * archivo y que no exceda el tope. Un rechazo aqui ahorra subir 10 MB para
 * recibir un error; un archivo que pase sigue pudiendo ser rechazado por el
 * servidor, y eso es correcto — la firma solo se puede leer alli.
 */
export function problemaConElArchivo(archivo: File | null): string | null {
  if (archivo === null) {
    return 'Elija un archivo.';
  }

  if (archivo.size === 0) {
    return 'El archivo esta vacio.';
  }

  if (archivo.size > TAMANO_MAXIMO_BYTES) {
    const mb = (archivo.size / 1024 / 1024).toFixed(1);
    return `La imagen pesa ${mb} MB y el maximo es 2 MB. Reduzcala antes de subirla.`;
  }

  return null;
}
