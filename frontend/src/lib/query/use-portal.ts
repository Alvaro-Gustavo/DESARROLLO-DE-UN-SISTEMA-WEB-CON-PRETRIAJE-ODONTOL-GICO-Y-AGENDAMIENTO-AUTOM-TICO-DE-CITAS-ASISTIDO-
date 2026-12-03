'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import {
  actualizarServicio,
  crearServicio,
  eliminarServicio,
  listarParaPanel,
  listarVitrina,
  quitarImagenDeServicio,
  subirImagenDeServicio,
} from '@/lib/api/portal';
import { mensajeParaUsuario } from '@/lib/http/errores';
import {
  guardarServicio,
  type CambioDeImagen,
  type OperacionesDelPortal,
  type ResultadoDeGuardado,
} from '@/lib/portal/guardar-servicio';
import { claves } from '@/lib/query/claves';
import type { CambiosServicioPortal, GuardarServicioPortal } from '@/types/api';

/**
 * Hooks del gestor de contenidos del portal.
 *
 * DOS DECISIONES DE CACHE:
 *
 *   1. LA VITRINA SE CACHEA LARGO. El contenido cambia cuando recepcion lo
 *      cambia, no por si solo, y lo ve un visitante que entra una vez. Cinco
 *      minutos evitan que la portada pida la lista en cada navegacion interna.
 *
 *   2. EL PANEL, CORTO. Puede haber dos recepcionistas editando, y una lista
 *      obsoleta haria que la segunda sobrescribiera trabajo de la primera sin
 *      verlo. Treinta segundos, el mismo criterio que la disponibilidad.
 *
 * TODAS LAS MUTACIONES INVALIDAN EL PREFIJO `['portal']`, no solo la clave del
 * panel: publicar o editar cambia lo que ve el visitante, y dejar la vitrina
 * cacheada haria que la portada siguiera mostrando el texto viejo despues de
 * guardarlo. Invalidar el prefijo cuesta una peticion de mas en el peor caso.
 */

/** La vitrina para el portal informativo. No necesita sesion. */
export function useVitrinaDelPortal() {
  return useQuery({
    queryKey: claves.portal.vitrina(),
    queryFn: ({ signal }) => listarVitrina(signal),
    staleTime: 5 * 60_000,
  });
}

/** Todo el contenido, borradores incluidos. Exige rol de gestion. */
export function useServiciosDelPanel(habilitado = true) {
  return useQuery({
    queryKey: claves.portal.panel(),
    queryFn: ({ signal }) => listarParaPanel(signal),
    enabled: habilitado,
    staleTime: 30_000,
  });
}

/**
 * Invalida las dos listas. Se comparte entre las tres mutaciones.
 *
 * Extraido a una funcion y no repetido en cada `onSuccess` porque son varias
 * mutaciones con la misma necesidad: la que se olvidara de invalidar dejaria al
 * panel mostrando lo que acaba de cambiar.
 */
function useRefrescarPortal(): () => Promise<void> {
  const cliente = useQueryClient();

  return async () => {
    await cliente.invalidateQueries({ queryKey: claves.portal.todo() });
  };
}

/** Las llamadas reales que orquesta `guardarServicio`. */
const OPERACIONES: OperacionesDelPortal = {
  crear: crearServicio,
  actualizar: actualizarServicio,
  subirImagen: subirImagenDeServicio,
  quitarImagen: quitarImagenDeServicio,
};

/**
 * Traduce un fallo de la imagen a algo accionable.
 *
 * HACE FALTA: el backend rechaza un archivo que no es imagen con un 400 cuyo
 * texto `AllExceptionsFilter` sustituye por «Solicitud invalida». A recepcion eso
 * no le dice nada sobre un HEIC del movil o un PDF, que son los dos errores
 * probables. El detalle real queda en el log del servidor.
 */
function mensajeDeImagen(error: unknown): string {
  const esRechazo =
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    (error as { status: number }).status === 400;

  return esRechazo
    ? 'No se pudo usar ese archivo. Suba una imagen PNG, JPEG o WebP de menos de 2 MB.'
    : mensajeParaUsuario(error);
}

/**
 * Alta o edicion de un servicio con su imagen, en un solo envio del formulario.
 *
 * UN SOLO AVISO POR GUARDADO, aunque sean hasta tres peticiones: recepcion pulso
 * un boton y espera una respuesta, no tres.
 *
 * SE REFRESCA TAMBIEN EN EL GUARDADO PARCIAL, porque entonces el servidor si
 * cambio —la fila existe— y el muro tiene que mostrarla.
 */
export function useGuardarServicio() {
  const refrescar = useRefrescarPortal();

  return useMutation({
    mutationFn: ({
      id,
      datos,
      imagen,
    }: {
      readonly id: string | null;
      readonly datos: GuardarServicioPortal;
      readonly imagen: CambioDeImagen;
    }) => guardarServicio(OPERACIONES, id, datos, imagen),
    onSuccess: async (resultado: ResultadoDeGuardado) => {
      await refrescar();

      if (resultado.estado === 'completo') {
        toast.success(
          resultado.servicio.activo
            ? 'Servicio publicado en el portal.'
            : 'Servicio guardado como borrador.',
        );
        return;
      }

      toast.error(
        resultado.paso === 'imagen'
          ? `El texto se guardo, pero la imagen no. ${mensajeDeImagen(resultado.error)}`
          : `Se guardo como borrador, pero no se pudo publicar. ${mensajeParaUsuario(resultado.error)}`,
      );
    },
    onError: (error: unknown) => toast.error(mensajeParaUsuario(error)),
  });
}

export function useActualizarServicio() {
  const refrescar = useRefrescarPortal();

  return useMutation({
    mutationFn: ({
      id,
      cambios,
    }: {
      readonly id: string;
      readonly cambios: CambiosServicioPortal;
    }) => actualizarServicio(id, cambios),
    onSuccess: async () => {
      await refrescar();
      toast.success('Cambios guardados.');
    },
    onError: (error: unknown) => toast.error(mensajeParaUsuario(error)),
  });
}

export function useEliminarServicio() {
  const refrescar = useRefrescarPortal();

  return useMutation({
    mutationFn: (id: string) => eliminarServicio(id),
    onSuccess: async () => {
      await refrescar();
      toast.success('Servicio eliminado.');
    },
    onError: (error: unknown) => toast.error(mensajeParaUsuario(error)),
  });
}
