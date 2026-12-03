import { api } from '@/lib/http/cliente';
import type {
  ActualizarMiPerfilPublico,
  ActualizarTipoTratamiento,
  CrearTipoTratamiento,
  DoctorRespuesta,
  PaginaRespuesta,
  ProfesionalPublico,
  TipoTratamientoRespuesta,
} from '@/types/api';

/**
 * Llamadas al catalogo de tratamientos.
 *
 * Se separan de los componentes para que el contrato con el backend se lea de
 * una vez —rutas, metodos y formas— sin ir persiguiendolo por dentro de los
 * hooks.
 */

/**
 * Techo de pagina del backend (`TAMANO_PAGINA_MAXIMO`).
 *
 * Se pide el maximo a proposito: el catalogo de UN odontologo son unas decenas
 * de lineas, asi que cabe entero en una pagina y el filtrado por estado se
 * resuelve en el navegador, instantaneo y sin ir al servidor. Es lo que hace que
 * las pestañas de la barra de filtros no parpadeen.
 *
 * Lo que NO se hace es fingir que eso siempre se cumple: si el catalogo superara
 * esta cifra, la pantalla lo dice en vez de mostrar un subconjunto en silencio.
 */
export const TAMANO_PAGINA_MAXIMO = 100;

/**
 * Catalogo completo de un doctor, sin filtrar por `activo`.
 *
 * El filtro `?activo=` existe en la API y no se usa aqui: se trae el catalogo
 * entero una vez y se filtra en cliente. Con el filtro en el servidor harian
 * falta tres entradas de cache distintas —todos, activos, retirados— y una
 * actualizacion optimista tendria que mantener las tres coherentes a mano. Con
 * una sola entrada, desactivar un tratamiento es un cambio y ya.
 */
export const listarCatalogoDeDoctor = (
  doctorId: string,
  signal?: AbortSignal,
): Promise<PaginaRespuesta<TipoTratamientoRespuesta>> =>
  api.get<PaginaRespuesta<TipoTratamientoRespuesta>>(
    `/tipos-tratamiento?doctorId=${encodeURIComponent(doctorId)}&tamanoPagina=${TAMANO_PAGINA_MAXIMO}`,
    signal,
  );

/**
 * Alta en el catalogo propio.
 *
 * El backend responde 201 y devuelve la fila creada CON SU `id` real. Ese id es
 * el que sustituye al provisional de la actualizacion optimista: sin el, la
 * tarjeta recien creada quedaria con una clave inventada y el siguiente PATCH
 * sobre ella iria a una ruta inexistente.
 */
export const crearTratamiento = (
  cuerpo: CrearTipoTratamiento,
): Promise<TipoTratamientoRespuesta> =>
  api.post<TipoTratamientoRespuesta>('/tipos-tratamiento', cuerpo);

/**
 * Edicion y baja logica. La misma ruta para las dos cosas.
 *
 * No hay `DELETE` en este recurso: retirar es `{ activo: false }`. Citas y
 * presupuestos ya emitidos apuntan al tratamiento con `ON DELETE RESTRICT`, asi
 * que un borrado fisico funcionaria solo mientras nadie lo hubiera usado — es
 * decir, fallaria justo con los tratamientos que importan.
 */
export const actualizarTratamiento = (
  id: string,
  cambios: ActualizarTipoTratamiento,
): Promise<TipoTratamientoRespuesta> =>
  api.patch<TipoTratamientoRespuesta>(`/tipos-tratamiento/${id}`, cambios);

/**
 * Perfil de doctor del usuario autenticado.
 *
 * Responde 404 a quien no es odontologo. Ese 404 NO es un fallo: es la via por
 * la que la pantalla sabe que quien mira no tiene catalogo propio, y se traduce
 * en un mensaje claro en vez de en un error rojo.
 */
export const obtenerMiPerfilDoctor = (
  signal?: AbortSignal,
): Promise<DoctorRespuesta> =>
  api.get<DoctorRespuesta>('/doctores/mi-perfil', signal);

/**
 * Sube o sustituye la portada de un tratamiento propio.
 *
 * Mismo contrato que la imagen del portal: campo `imagen` del multipart, sin
 * declarar el `Content-Type` —lo compone el navegador con su boundary— y sin
 * sanear el nombre, que el servidor descarta.
 */
export const subirPortadaDeTratamiento = (
  id: string,
  archivo: File,
): Promise<TipoTratamientoRespuesta> => {
  const formulario = new FormData();
  formulario.append('imagen', archivo);

  return api.subir<TipoTratamientoRespuesta>(
    `/tipos-tratamiento/${id}/imagen`,
    formulario,
  );
};

/** Retira la portada conservando el tratamiento. */
export const quitarPortadaDeTratamiento = (
  id: string,
): Promise<TipoTratamientoRespuesta> =>
  api.delete<TipoTratamientoRespuesta>(`/tipos-tratamiento/${id}/imagen`);

/*
 * PERFIL PUBLICO DEL ODONTOLOGO (2026-10-09). Mismo contrato que el CMS de
 * recepcion: el texto por PATCH JSON y la foto por su propio POST multipart,
 * campo `imagen`. El perfil sale del token: las rutas no llevan identificador.
 */
export const actualizarMiPerfilPublico = (
  cambios: ActualizarMiPerfilPublico,
): Promise<DoctorRespuesta> =>
  api.patch<DoctorRespuesta>('/doctores/mi-perfil', cambios);

export const subirMiFoto = (archivo: File): Promise<DoctorRespuesta> => {
  const formulario = new FormData();
  formulario.append('imagen', archivo);

  return api.subir<DoctorRespuesta>('/doctores/mi-perfil/foto', formulario);
};

export const quitarMiFoto = (): Promise<DoctorRespuesta> =>
  api.delete<DoctorRespuesta>('/doctores/mi-perfil/foto');

/** Directorio publico «Nuestro equipo». Sin sesion: lo sirve un `@Publico`. */
export const listarEquipo = (
  signal?: AbortSignal,
): Promise<readonly ProfesionalPublico[]> =>
  api.get<readonly ProfesionalPublico[]>('/portal/equipo', signal);
