import { api } from '@/lib/http/cliente';
import type {
  CambiosServicioPortal,
  GuardarServicioPortal,
  ServicioPortalRespuesta,
} from '@/types/api';

/**
 * Gestor de contenidos del portal (mini-CMS).
 *
 * DOS LECTURAS DISTINTAS CONTRA RUTAS DISTINTAS, y la separacion es del backend,
 * no una decision de este archivo:
 *
 *   `listarVitrina`   -> `GET /servicios-portal`        publico, solo lo activo
 *   `listarParaPanel` -> `GET /servicios-portal/admin`  con rol, incluye borradores
 *
 * No es un parametro `?incluirInactivos` sobre la misma ruta a proposito: con un
 * parametro, la diferencia entre la portada y el panel seria un valor de query
 * string, y un olvido expondria los borradores de recepcion en la pagina publica.
 * Siendo dos rutas, la publica no tiene forma de devolverlos.
 */

/**
 * La vitrina para el portal informativo.
 *
 * NO NECESITA SESION. Es el unico endpoint del sistema del que se puede decir eso
 * sin ser de autenticacion, y por eso esta pantalla funciona para quien llega
 * desde un buscador. Aun asi la llamada pasa por `api.get`, que adjunta las
 * cookies si las hay: no estorban y asi el cliente HTTP sigue siendo uno solo.
 */
export const listarVitrina = (
  signal?: AbortSignal,
): Promise<readonly ServicioPortalRespuesta[]> =>
  api.get<readonly ServicioPortalRespuesta[]>('/servicios-portal', signal);

/** Todo el contenido, borradores incluidos. Exige SUPERADMIN o RECEPCIONISTA. */
export const listarParaPanel = (
  signal?: AbortSignal,
): Promise<readonly ServicioPortalRespuesta[]> =>
  api.get<readonly ServicioPortalRespuesta[]>('/servicios-portal/admin', signal);

export const crearServicio = (
  cuerpo: GuardarServicioPortal,
): Promise<ServicioPortalRespuesta> =>
  api.post<ServicioPortalRespuesta>('/servicios-portal', cuerpo);

/**
 * Edicion PARCIAL: solo viajan los campos presentes.
 *
 * Es lo que hace correcta la edicion concurrente. Con un PUT habria que mandar el
 * objeto completo, y dos recepcionistas con el panel abierto se sobrescribirian
 * el texto mutuamente con el valor que cada una leyo al entrar.
 */
export const actualizarServicio = (
  id: string,
  cambios: CambiosServicioPortal,
): Promise<ServicioPortalRespuesta> =>
  api.patch<ServicioPortalRespuesta>(`/servicios-portal/${id}`, cambios);

export const eliminarServicio = (id: string): Promise<void> =>
  api.delete<void>(`/servicios-portal/${id}`);

/**
 * Sube o reemplaza la imagen de un servicio.
 *
 * EL CAMPO SE LLAMA `imagen` Y ESO ES PARTE DEL CONTRATO: multer busca
 * exactamente esa parte del multipart. Un nombre distinto produce un 400
 * «adjunte la imagen» con el archivo perfectamente seleccionado, que es un fallo
 * desconcertante de diagnosticar desde la pantalla.
 *
 * NO SE DECLARA EL `Content-Type`: lo compone el navegador con su `boundary`.
 * `api.subir` existe precisamente para que ese detalle no haya que recordarlo en
 * cada llamada — ver su nota en el cliente HTTP.
 *
 * EL NOMBRE DEL ARCHIVO NO IMPORTA. El servidor lo descarta por completo y guarda
 * la imagen como `<uuid>.<ext>`, con la extension derivada de los primeros bytes
 * del archivo y no de lo que diga el nombre. Es su defensa contra el recorrido de
 * rutas, asi que no hace falta sanear nada aqui.
 */
export const subirImagenDeServicio = (
  id: string,
  archivo: File,
): Promise<ServicioPortalRespuesta> => {
  const formulario = new FormData();
  formulario.append('imagen', archivo);

  return api.subir<ServicioPortalRespuesta>(
    `/servicios-portal/${id}/imagen`,
    formulario,
  );
};

/** Retira la imagen conservando el servicio y su texto. */
export const quitarImagenDeServicio = (
  id: string,
): Promise<ServicioPortalRespuesta> =>
  api.delete<ServicioPortalRespuesta>(`/servicios-portal/${id}/imagen`);
