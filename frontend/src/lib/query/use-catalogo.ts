'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import {
  actualizarTratamiento,
  crearTratamiento,
  listarCatalogoDeDoctor,
  obtenerMiPerfilDoctor,
  quitarPortadaDeTratamiento,
  subirPortadaDeTratamiento,
  actualizarMiPerfilPublico,
  listarEquipo,
  quitarMiFoto,
  subirMiFoto,
} from '@/lib/api/tratamientos';
import { guardarPerfilPublico } from '@/lib/portal/guardar-perfil';
import type { CambioDeImagen } from '@/lib/portal/guardar-servicio';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { claves } from '@/lib/query/claves';
import type {
  ActualizarMiPerfilPublico,
  ActualizarTipoTratamiento,
  CrearTipoTratamiento,
  PaginaRespuesta,
  TipoTratamientoRespuesta,
} from '@/types/api';

/**
 * Estado de servidor del catalogo: lectura y las dos mutaciones.
 *
 * Toda la coreografia optimista vive aqui y no en los componentes. Repartirla
 * por la interfaz es como acaba habiendo un boton que revierte al fallar y otro
 * que no.
 */

/**
 * Un tratamiento tal y como se PINTA, que no es igual a como se guarda.
 *
 * `pendiente` solo existe en el navegador: marca la fila que ya se ve pero que
 * el servidor todavia no ha confirmado. No viaja en ninguna peticion.
 */
export interface TratamientoEnPantalla extends TipoTratamientoRespuesta {
  readonly pendiente?: boolean;
}

type PaginaDeCatalogo = PaginaRespuesta<TratamientoEnPantalla>;

/** Prefijo de los identificadores provisionales de una alta optimista. */
const PREFIJO_PROVISIONAL = 'provisional:';

export const esProvisional = (id: string): boolean =>
  id.startsWith(PREFIJO_PROVISIONAL);

/**
 * Perfil de doctor del usuario. Es lo que da el `doctorId` del catalogo propio.
 *
 * `staleTime: Infinity` porque el perfil de doctor de una sesion no cambia
 * mientras dura la sesion. Volver a pedirlo en cada montaje seria una llamada
 * por navegacion para obtener siempre lo mismo.
 */
/**
 * Perfil de doctor del usuario autenticado.
 *
 * `habilitado` por defecto en `true` para no cambiar el contrato de quien ya lo
 * usaba: las pantallas del odontologo lo piden siempre. La caja, en cambio, lo
 * consulta desde un panel que ven tres roles, y `GET /doctores/mi-perfil`
 * responde **404 a quien no tiene perfil de doctor** —recepcion, administracion—.
 * Pedirlo igualmente seria una llamada que se sabe fallida en cada visita.
 */
export function useMiPerfilDoctor(habilitado = true) {
  return useQuery({
    queryKey: claves.miPerfilDoctor,
    queryFn: ({ signal }) => obtenerMiPerfilDoctor(signal),
    enabled: habilitado,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function useCatalogo(doctorId: string | undefined) {
  return useQuery({
    queryKey: claves.catalogoDeDoctor(doctorId ?? 'sin-doctor'),
    queryFn: ({ signal }) => listarCatalogoDeDoctor(doctorId!, signal),
    // Sin doctorId no hay catalogo que pedir: la consulta espera en vez de
    // lanzar una peticion con `undefined` en la query string.
    enabled: doctorId !== undefined,
  });
}

/**
 * Alta optimista.
 *
 * La tarjeta aparece antes de que el servidor conteste, con un id provisional y
 * marcada como pendiente. Tres finales posibles:
 *
 *   - Exito: el id provisional se sustituye por el real que devuelve el 201.
 *     Es imprescindible; con el id inventado, el primer PATCH sobre esa tarjeta
 *     iria a una ruta que no existe.
 *   - Error: se restaura el snapshot previo y se avisa. No se deja "a medias".
 *   - Siempre: se invalida la consulta para que la verdad la ponga el servidor.
 */
export function useCrearTratamiento(doctorId: string | undefined) {
  const clienteDeConsultas = useQueryClient();
  const clave = claves.catalogoDeDoctor(doctorId ?? 'sin-doctor');

  return useMutation({
    mutationFn: (cuerpo: CrearTipoTratamiento) => crearTratamiento(cuerpo),

    onMutate: async (cuerpo: CrearTipoTratamiento) => {
      // Sin esto, un refetch en vuelo puede aterrizar DESPUES de la escritura
      // optimista y pisarla con datos anteriores: la tarjeta nueva
      // desapareceria sola un instante despues de aparecer.
      await clienteDeConsultas.cancelQueries({ queryKey: clave });

      const anterior =
        clienteDeConsultas.getQueryData<PaginaDeCatalogo>(clave);

      const provisional: TratamientoEnPantalla = {
        id: `${PREFIJO_PROVISIONAL}${crypto.randomUUID()}`,
        doctorId: doctorId ?? '',
        nombre: cuerpo.nombre,
        precioBase: cuerpo.precioBase,
        duracionMinutos: cuerpo.duracionMinutos,
        // Todo tratamiento nace ofertable: lo fija el DEFAULT de la columna.
        activo: true,
        // La portada se sube DESPUES del alta, cuando ya hay id real.
        imagenUrl: null,
        descripcion: cuerpo.descripcion ?? null,
        pendiente: true,
      };

      clienteDeConsultas.setQueryData<PaginaDeCatalogo>(clave, (pagina) =>
        pagina === undefined
          ? {
              items: [provisional],
              total: 1,
              pagina: 1,
              tamanoPagina: 1,
              totalPaginas: 1,
            }
          : {
              ...pagina,
              items: [provisional, ...pagina.items],
              total: pagina.total + 1,
            },
      );

      return { anterior, idProvisional: provisional.id };
    },

    onSuccess: (creado, _cuerpo, contexto) => {
      clienteDeConsultas.setQueryData<PaginaDeCatalogo>(clave, (pagina) =>
        pagina === undefined
          ? pagina
          : {
              ...pagina,
              items: pagina.items.map((item) =>
                item.id === contexto.idProvisional ? creado : item,
              ),
            },
      );
      toast.success(`"${creado.nombre}" se anadio a su catalogo.`);
    },

    onError: (error: unknown, _cuerpo, contexto) => {
      clienteDeConsultas.setQueryData<PaginaDeCatalogo>(
        clave,
        contexto?.anterior,
      );
      toast.error('No se pudo crear el tratamiento', {
        description: mensajeParaUsuario(error),
      });
    },

    onSettled: () => {
      void clienteDeConsultas.invalidateQueries({ queryKey: clave });
    },
  });
}

export interface CambioDeTratamiento {
  readonly id: string;
  readonly cambios: ActualizarTipoTratamiento;
}

/**
 * Edicion y baja logica, tambien optimistas.
 *
 * Cubre los dos gestos de la pantalla: guardar el formulario de edicion y
 * accionar el interruptor de oferta. Son el mismo PATCH, asi que comparten
 * mutacion en vez de duplicar la logica de reversion.
 */
export function useActualizarTratamiento(doctorId: string | undefined) {
  const clienteDeConsultas = useQueryClient();
  const clave = claves.catalogoDeDoctor(doctorId ?? 'sin-doctor');

  return useMutation({
    mutationFn: ({ id, cambios }: CambioDeTratamiento) =>
      actualizarTratamiento(id, cambios),

    onMutate: async ({ id, cambios }: CambioDeTratamiento) => {
      await clienteDeConsultas.cancelQueries({ queryKey: clave });

      const anterior =
        clienteDeConsultas.getQueryData<PaginaDeCatalogo>(clave);

      clienteDeConsultas.setQueryData<PaginaDeCatalogo>(clave, (pagina) =>
        pagina === undefined
          ? pagina
          : {
              ...pagina,
              items: pagina.items.map((item) =>
                item.id === id ? { ...item, ...cambios, pendiente: true } : item,
              ),
            },
      );

      return { anterior };
    },

    onSuccess: (actualizado) => {
      clienteDeConsultas.setQueryData<PaginaDeCatalogo>(clave, (pagina) =>
        pagina === undefined
          ? pagina
          : {
              ...pagina,
              items: pagina.items.map((item) =>
                item.id === actualizado.id ? actualizado : item,
              ),
            },
      );
    },

    onError: (error: unknown, _variables, contexto) => {
      clienteDeConsultas.setQueryData<PaginaDeCatalogo>(
        clave,
        contexto?.anterior,
      );
      toast.error('No se pudo guardar el cambio', {
        description: mensajeParaUsuario(error),
      });
    },

    onSettled: () => {
      void clienteDeConsultas.invalidateQueries({ queryKey: clave });
    },
  });
}

/**
 * Cambio de portada: un archivo nuevo, o `null` para quitarla.
 *
 * SIN OPTIMISMO, al contrario que el resto del catalogo. Una foto no se puede
 * pintar «provisional» con su ruta definitiva —la decide el servidor— y el
 * rechazo mas probable (un archivo que no es imagen) lo explica el aviso. La
 * tarjeta cambia cuando el servidor confirma.
 */
export function usePortadaDeTratamiento(doctorId: string | undefined) {
  const clienteDeConsultas = useQueryClient();
  const clave = claves.catalogoDeDoctor(doctorId ?? 'sin-doctor');

  return useMutation({
    mutationFn: ({ id, archivo }: { id: string; archivo: File | null }) =>
      archivo === null
        ? quitarPortadaDeTratamiento(id)
        : subirPortadaDeTratamiento(id, archivo),

    onSuccess: (actualizado) => {
      clienteDeConsultas.setQueryData<PaginaDeCatalogo>(clave, (pagina) =>
        pagina === undefined
          ? pagina
          : {
              ...pagina,
              items: pagina.items.map((item) =>
                item.id === actualizado.id ? actualizado : item,
              ),
            },
      );
    },

    onError: (error: unknown) => {
      toast.error('No se pudo guardar la portada', {
        description: mensajeParaUsuario(error),
      });
    },

    onSettled: () => {
      void clienteDeConsultas.invalidateQueries({ queryKey: clave });
    },
  });
}

/** Directorio publico «Nuestro equipo». No necesita sesion. */
export function useEquipoPublico() {
  return useQuery({
    queryKey: claves.equipo(),
    queryFn: ({ signal }) => listarEquipo(signal),
    staleTime: 5 * 60_000,
  });
}

/**
 * Guardar el perfil publico propio: texto y, despues, la foto.
 *
 * El orden y el resultado parcial los decide `guardarPerfilPublico` (probado).
 * Aqui solo se refresca lo que cambio: el perfil propio y el directorio.
 */
export function useGuardarMiPerfilPublico() {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: ({
      texto,
      imagen,
    }: {
      texto: ActualizarMiPerfilPublico;
      imagen: CambioDeImagen;
    }) =>
      guardarPerfilPublico(
        {
          actualizarTexto: actualizarMiPerfilPublico,
          subirFoto: subirMiFoto,
          quitarFoto: quitarMiFoto,
        },
        texto,
        imagen,
      ),

    onSuccess: (resultado) => {
      clienteDeConsultas.setQueryData(claves.miPerfilDoctor, resultado.perfil);
      void clienteDeConsultas.invalidateQueries({ queryKey: claves.equipo() });

      if (resultado.estado === 'parcial') {
        toast.warning('El texto se guardo, pero la foto no', {
          description: mensajeParaUsuario(resultado.error),
        });
      } else {
        toast.success('Su perfil publico se actualizo.');
      }
    },

    onError: (error: unknown) => {
      toast.error('No se pudo guardar el perfil', {
        description: mensajeParaUsuario(error),
      });
    },
  });
}
