'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import {
  consultarDisponibilidad,
  definirJornada,
  eliminarExcepcion,
  listarExcepciones,
  obtenerJornadaDe,
  obtenerMiJornada,
  registrarExcepcion,
} from '@/lib/api/horarios';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { claves } from '@/lib/query/claves';
import type {
  DefinirJornada,
  JornadaRespuesta,
  RegistrarExcepcion,
} from '@/types/api';

/**
 * Hooks de jornada, excepciones y disponibilidad.
 *
 * DOS DECISIONES DE CACHE QUE CONVIENE DEJAR ESCRITAS:
 *
 *   1. La jornada se cachea sin caducidad corta. Es configuracion laboral: cambia
 *      cuando el profesional la cambia, no por si sola, y quien la cambia es esta
 *      misma pantalla — asi que la invalidacion es local y no hace falta sondear.
 *
 *   2. La disponibilidad NO. Depende de las citas de otros, que se crean mientras
 *      esta pantalla esta abierta. Una rejilla cacheada mucho tiempo ofertaria
 *      huecos que otro paciente acaba de tomar, y el conflicto saldria al reservar
 *      —cuando ya es tarde— en vez de al mirar.
 */

/** Jornada del profesional autenticado. Solo tiene sentido con rol ODONTOLOGO. */
export function useMiJornada(habilitado = true) {
  return useQuery({
    queryKey: claves.jornadaDeDoctor('mi-jornada'),
    queryFn: ({ signal }) => obtenerMiJornada(signal),
    enabled: habilitado,
  });
}

export function useJornadaDe(doctorId: string | undefined) {
  return useQuery({
    queryKey: claves.jornadaDeDoctor(doctorId ?? 'sin-doctor'),
    queryFn: ({ signal }) => obtenerJornadaDe(doctorId as string, signal),
    enabled: doctorId !== undefined,
  });
}

/**
 * Reemplaza la jornada completa.
 *
 * SIN ACTUALIZACION OPTIMISTA, a diferencia del catalogo de tratamientos. No es
 * incoherencia: ahi una fila nueva aparece sola y, si falla, se retira. Aqui el
 * servidor puede rechazar el conjunto por un cruce que la validacion local no
 * previo, y pintar una semana entera como si estuviera guardada para luego
 * revertirla haria dudar al profesional de que es lo que hay guardado de verdad.
 *
 * Al tener exito escribe la respuesta del servidor en cache en vez de invalidar:
 * el PUT ya devuelve la jornada canonica, asi que pedirla otra vez seria una
 * llamada de mas para el mismo dato.
 */
export function useDefinirJornada(doctorId: string | undefined, clave: string) {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: (cuerpo: DefinirJornada) =>
      definirJornada(doctorId as string, cuerpo),
    onSuccess: (jornada: JornadaRespuesta) => {
      clienteDeConsultas.setQueryData(claves.jornadaDeDoctor(clave), jornada);
      // La jornada acaba de cambiar, asi que los huecos ofertables tambien.
      void clienteDeConsultas.invalidateQueries({
        queryKey: ['disponibilidad'],
      });
      toast.success('Jornada guardada.');
    },
    onError: (error: unknown) => {
      toast.error(mensajeParaUsuario(error));
    },
  });
}

export function useExcepciones(
  doctorId: string | undefined,
  desde: string,
  hasta: string,
) {
  return useQuery({
    queryKey: claves.excepcionesDeDoctor(
      doctorId ?? 'sin-doctor',
      desde,
      hasta,
    ),
    queryFn: ({ signal }) =>
      listarExcepciones(doctorId as string, desde, hasta, signal),
    enabled: doctorId !== undefined,
  });
}

/**
 * Registra un cierre o una apertura extraordinaria.
 *
 * Invalida DOS cosas: el listado de excepciones y la disponibilidad. La segunda es
 * la que importa — si no se invalidara, la rejilla seguiria ofertando el dia que
 * se acaba de cerrar, y el usuario veria su propio cambio no surtir efecto.
 */
export function useRegistrarExcepcion(
  doctorId: string | undefined,
  desde: string,
  hasta: string,
) {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: (cuerpo: RegistrarExcepcion) => registrarExcepcion(cuerpo),
    onSuccess: () => {
      void clienteDeConsultas.invalidateQueries({
        queryKey: claves.excepcionesDeDoctor(
          doctorId ?? 'sin-doctor',
          desde,
          hasta,
        ),
      });
      void clienteDeConsultas.invalidateQueries({
        queryKey: ['disponibilidad'],
      });
      toast.success('Excepcion registrada.');
    },
    onError: (error: unknown) => {
      toast.error(mensajeParaUsuario(error));
    },
  });
}

export function useEliminarExcepcion(
  doctorId: string | undefined,
  desde: string,
  hasta: string,
) {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => eliminarExcepcion(id),
    onSuccess: () => {
      void clienteDeConsultas.invalidateQueries({
        queryKey: claves.excepcionesDeDoctor(
          doctorId ?? 'sin-doctor',
          desde,
          hasta,
        ),
      });
      void clienteDeConsultas.invalidateQueries({
        queryKey: ['disponibilidad'],
      });
      toast.success('Excepcion retirada.');
    },
    onError: (error: unknown) => {
      toast.error(mensajeParaUsuario(error));
    },
  });
}

/**
 * Rejilla de huecos ofertables.
 *
 * `staleTime` corto y deliberado: la agenda cambia por acciones de otras personas
 * mientras esta pantalla esta abierta. Treinta segundos evita una tormenta de
 * peticiones al navegar sin dejar que la rejilla envejezca hasta mentir.
 */
export function useDisponibilidad(
  doctorId: string | undefined,
  desde: string,
  hasta: string,
  duracionMinutos: number,
) {
  return useQuery({
    queryKey: claves.disponibilidad(
      doctorId ?? 'sin-doctor',
      desde,
      hasta,
      duracionMinutos,
    ),
    queryFn: ({ signal }) =>
      consultarDisponibilidad(
        doctorId as string,
        desde,
        hasta,
        duracionMinutos,
        signal,
      ),
    enabled: doctorId !== undefined,
    staleTime: 30_000,
  });
}
