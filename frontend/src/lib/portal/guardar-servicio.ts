import type {
  CambiosServicioPortal,
  GuardarServicioPortal,
  ServicioPortalRespuesta,
} from '@/types/api';

/**
 * Guardar un servicio del portal con su imagen en UN solo paso para recepcion.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * POR QUE SE ORQUESTA AQUI Y NO CON UN ENDPOINT NUEVO
 * ────────────────────────────────────────────────────────────────────────────
 *
 * El backend ya tiene las dos piezas: `POST /servicios-portal` (JSON) y
 * `POST /servicios-portal/:id/imagen` (multipart, con verificacion de firma y
 * tope de 2 MB). La imagen necesita un `id`, asi que antes la subida estaba en la
 * tarjeta, despues de crear. Juntar las dos en el servidor —un `multipart` con
 * JSON y archivo— obligaria a coordinar una fila de la base y un archivo en disco
 * dentro de la misma peticion, con su propia limpieza si una de las dos falla. Un
 * endpoint temporal dejaria imagenes huerfanas que alguien tendria que barrer.
 *
 * Encadenar las dos llamadas desde el cliente da el mismo resultado al usuario
 * —un solo boton— sin tocar la API, y el unico riesgo nuevo, que la segunda
 * llamada falle, se resuelve con el orden de abajo.
 *
 * EL SERVICIO NACE COMO BORRADOR SI LLEVA IMAGEN, y se publica al final. Si se
 * creara ya publicado y la subida fallara, el portal publico mostraria durante un
 * rato una tarjeta sin la foto que recepcion eligio. Asi, un fallo a mitad deja
 * un borrador invisible y completo de texto, que se reintenta desde el mismo
 * formulario.
 */

/** Lo que el formulario quiere hacer con la imagen. */
export type CambioDeImagen =
  | { readonly tipo: 'conservar' }
  | { readonly tipo: 'subir'; readonly archivo: File }
  | { readonly tipo: 'quitar' };

/** Las cuatro llamadas a la API, inyectadas para poder probar el orden. */
export interface OperacionesDelPortal {
  crear(cuerpo: GuardarServicioPortal): Promise<ServicioPortalRespuesta>;
  actualizar(
    id: string,
    cambios: CambiosServicioPortal,
  ): Promise<ServicioPortalRespuesta>;
  subirImagen(id: string, archivo: File): Promise<ServicioPortalRespuesta>;
  quitarImagen(id: string): Promise<ServicioPortalRespuesta>;
}

/**
 * `completo`: todo se guardo.
 *
 * `parcial`: el texto se guardo —la fila existe y `servicio` es su estado real—
 * pero fallo un paso posterior. El llamante tiene que pasar a EDITAR ese
 * servicio, no volver a crearlo: reintentar como alta duplicaria la tarjeta.
 *
 * Si falla el primer paso no se devuelve nada: se lanza el error, porque no se
 * guardo nada y el formulario sigue siendo un alta.
 */
export type ResultadoDeGuardado =
  | { readonly estado: 'completo'; readonly servicio: ServicioPortalRespuesta }
  | {
      readonly estado: 'parcial';
      readonly servicio: ServicioPortalRespuesta;
      readonly paso: 'imagen' | 'publicacion';
      readonly error: unknown;
    };

export async function guardarServicio(
  operaciones: OperacionesDelPortal,
  idExistente: string | null,
  datos: GuardarServicioPortal,
  imagen: CambioDeImagen,
): Promise<ResultadoDeGuardado> {
  if (idExistente !== null) {
    return editar(operaciones, idExistente, datos, imagen);
  }

  if (imagen.tipo !== 'subir') {
    return { estado: 'completo', servicio: await operaciones.crear(datos) };
  }

  const quierePublicar = datos.activo !== false;
  let servicio = await operaciones.crear({ ...datos, activo: false });

  try {
    servicio = await operaciones.subirImagen(servicio.id, imagen.archivo);
  } catch (error) {
    return { estado: 'parcial', servicio, paso: 'imagen', error };
  }

  if (!quierePublicar) {
    return { estado: 'completo', servicio };
  }

  try {
    servicio = await operaciones.actualizar(servicio.id, { activo: true });
  } catch (error) {
    return { estado: 'parcial', servicio, paso: 'publicacion', error };
  }

  return { estado: 'completo', servicio };
}

/**
 * En una edicion el servicio ya puede estar publicado con su imagen anterior, que
 * es un estado valido. Por eso aqui el texto va primero y la imagen despues: si
 * la imagen falla, el portal sigue mostrando la foto que ya tenia, no una tarjeta
 * a medias.
 */
async function editar(
  operaciones: OperacionesDelPortal,
  id: string,
  datos: GuardarServicioPortal,
  imagen: CambioDeImagen,
): Promise<ResultadoDeGuardado> {
  let servicio = await operaciones.actualizar(id, datos);

  if (imagen.tipo === 'conservar') {
    return { estado: 'completo', servicio };
  }

  try {
    servicio =
      imagen.tipo === 'subir'
        ? await operaciones.subirImagen(id, imagen.archivo)
        : await operaciones.quitarImagen(id);
  } catch (error) {
    return { estado: 'parcial', servicio, paso: 'imagen', error };
  }

  return { estado: 'completo', servicio };
}
