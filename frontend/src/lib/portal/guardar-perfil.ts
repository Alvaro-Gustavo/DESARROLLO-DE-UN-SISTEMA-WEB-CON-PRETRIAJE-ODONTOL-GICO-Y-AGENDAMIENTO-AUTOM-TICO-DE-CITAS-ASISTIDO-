import type { CambioDeImagen } from '@/lib/portal/guardar-servicio';
import type { ActualizarMiPerfilPublico, DoctorRespuesta } from '@/types/api';

/**
 * Guardado del perfil publico del odontologo: TEXTO PRIMERO, IMAGEN DESPUES.
 *
 * EL MISMO ORDEN QUE EL CMS DE RECEPCION (`guardarServicio`), y por la misma
 * razon: son dos escrituras con dos formatos de cuerpo, y la segunda puede
 * fallar sola —un archivo que no es imagen, un disco lleno—. Si fallara la
 * imagen, el texto ya esta guardado y el resultado lo dice; el editor sigue
 * abierto con la foto elegida para reintentar solo esa parte.
 *
 * Aqui no hay alta: el perfil ya existe (es el del token), asi que no hace falta
 * el baile de «crear como borrador y publicar» del portal.
 */
export interface OperacionesDelPerfil {
  actualizarTexto(cambios: ActualizarMiPerfilPublico): Promise<DoctorRespuesta>;
  subirFoto(archivo: File): Promise<DoctorRespuesta>;
  quitarFoto(): Promise<DoctorRespuesta>;
}

export type ResultadoDelPerfil =
  | { readonly estado: 'completo'; readonly perfil: DoctorRespuesta }
  | {
      readonly estado: 'parcial';
      readonly perfil: DoctorRespuesta;
      readonly error: unknown;
    };

export async function guardarPerfilPublico(
  operaciones: OperacionesDelPerfil,
  texto: ActualizarMiPerfilPublico,
  imagen: CambioDeImagen,
): Promise<ResultadoDelPerfil> {
  // Si el texto falla, se propaga: no se ha escrito nada y no se intenta la foto.
  let perfil = await operaciones.actualizarTexto(texto);

  if (imagen.tipo === 'conservar') {
    return { estado: 'completo', perfil };
  }

  try {
    perfil =
      imagen.tipo === 'subir'
        ? await operaciones.subirFoto(imagen.archivo)
        : await operaciones.quitarFoto();
  } catch (error) {
    return { estado: 'parcial', perfil, error };
  }

  return { estado: 'completo', perfil };
}
