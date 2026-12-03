'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { listarMisCitas } from '@/lib/api/padron';
import {
  consultarHuecos,
  listarProfesionales,
  listarTratamientosOfertables,
  reservarCita,
} from '@/lib/api/reservas';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { claves } from '@/lib/query/claves';
import type { AgendarCita, CitaRespuesta } from '@/types/api';

/**
 * Hooks del autoservicio del paciente (RN-05, RF-07).
 *
 * TRES DECISIONES DE CACHE, Y LA TERCERA ES LA QUE IMPORTA:
 *
 *   1. Los profesionales se cachean largo. El cuadro de una clinica cambia cuando
 *      se contrata a alguien, no mientras el paciente elige.
 *
 *   2. Los tratamientos, tambien largo. El catalogo lo edita el odontologo desde
 *      otra pantalla; si lo cambia mientras el paciente mira, lo peor que pasa es
 *      que se intente reservar algo retirado y el backend lo rechace.
 *
 *   3. LOS HUECOS, NO. Dependen de las citas de OTRAS personas, que se crean
 *      mientras esta pantalla esta abierta. Una rejilla cacheada ofertaria un
 *      hueco que otro paciente acaba de tomar, y el conflicto saldria al pulsar
 *      reservar —cuando el paciente ya eligio— en vez de al mirar. Treinta
 *      segundos es el mismo plazo que usa la pantalla del odontologo.
 */

/** El cuadro de profesionales. Solo tiene sentido con sesion de PACIENTE. */
export function useProfesionales(habilitado = true) {
  return useQuery({
    queryKey: claves.autoservicio.profesionales(),
    queryFn: ({ signal }) => listarProfesionales(signal),
    enabled: habilitado,
    staleTime: 10 * 60_000,
  });
}

/**
 * Catalogo ofertable del profesional elegido.
 *
 * `enabled` ATADO A QUE HAYA PROFESIONAL: sin el, la peticion iria a
 * `?doctorId=undefined` y el backend respondería 400. Es el patron que ya usa
 * `useJornadaDe`.
 */
export function useTratamientosDe(doctorId: string | undefined) {
  return useQuery({
    queryKey: claves.autoservicio.tratamientos(doctorId ?? 'sin-doctor'),
    queryFn: ({ signal }) =>
      listarTratamientosOfertables(doctorId as string, signal),
    enabled: doctorId !== undefined,
    staleTime: 10 * 60_000,
  });
}

/**
 * Huecos de un dia concreto para un tratamiento concreto.
 *
 * SE PIDE UN SOLO DIA (`desde === hasta`) y no la semana entera, a diferencia de
 * la pantalla del odontologo. El paciente decide dia a dia, y traer siete dias
 * para mostrar uno gastaria siete veces mas en el servidor por informacion que
 * probablemente no mire. Cambiar de dia es una peticion nueva, y esa peticion es
 * barata.
 */
export function useHuecosDelDia(
  doctorId: string | undefined,
  fecha: string | undefined,
  duracionMinutos: number | undefined,
) {
  const habilitado =
    doctorId !== undefined &&
    fecha !== undefined &&
    duracionMinutos !== undefined;

  return useQuery({
    queryKey: claves.autoservicio.huecos(
      doctorId ?? 'sin-doctor',
      fecha ?? 'sin-fecha',
      duracionMinutos ?? 0,
    ),
    queryFn: ({ signal }) =>
      consultarHuecos(
        doctorId as string,
        fecha as string,
        fecha as string,
        duracionMinutos as number,
        signal,
      ),
    enabled: habilitado,
    staleTime: 30_000,
  });
}

/** Las citas del propio titular, para la lista y para refrescarla al reservar. */
export function useMisCitas(habilitado = true) {
  return useQuery({
    queryKey: claves.autoservicio.misCitas(),
    queryFn: ({ signal }) => listarMisCitas(signal),
    enabled: habilitado,
    staleTime: 30_000,
  });
}

/**
 * Reservar la franja (RN-05).
 *
 * SIN ACTUALIZACION OPTIMISTA, Y ES UNA DECISION, no una omision. El resto de las
 * mutaciones del proyecto si la usan; esta no, por dos razones:
 *
 *   1. EL SERVIDOR DECIDE SI SE PUEDE. La franja la adjudica el EXCLUDE de
 *      PostgreSQL, no esta pantalla. Pintar la cita como creada y retirarla medio
 *      segundo despues con un 409 es peor que esperar: el paciente creeria por un
 *      instante que tiene una cita que no tiene.
 *   2. EL PLAZO LO PONE EL SERVIDOR. `reservaExpiraEn` sale de `min(ahora + 24 h,
 *      inicio − 2 h)` calculado con el reloj del backend. Inventarlo aqui
 *      mostraria un plazo que no es el real, y el paciente organizaria su pago
 *      contra una hora equivocada.
 *
 * SE INVALIDAN DOS COSAS AL ACERTAR: las citas propias —aparece la nueva— y los
 * huecos, porque la franja que acaba de tomarse ya no debe ofertarse a si mismo si
 * vuelve a mirar.
 */
export function useReservarCita() {
  const cliente = useQueryClient();

  return useMutation({
    mutationFn: (cuerpo: Omit<AgendarCita, 'pacienteId'>) =>
      reservarCita(cuerpo),

    onSuccess: async (cita: CitaRespuesta) => {
      await Promise.all([
        cliente.invalidateQueries({
          queryKey: claves.autoservicio.misCitas(),
        }),
        /*
          Se invalidan TODOS los huecos, no solo los del dia reservado. La clave
          lleva dentro doctor, fecha y duracion, y acertar la combinacion exacta
          exigiria reconstruirla aqui a partir del cuerpo enviado. Invalidar el
          prefijo es una peticion de mas en el peor caso, frente a una rejilla que
          sigue ofertando un hueco ya tomado.
        */
        cliente.invalidateQueries({ queryKey: ['autoservicio', 'huecos'] }),
      ]);

      toast.success(
        cita.reservaExpiraEn === null
          ? 'Reserva registrada.'
          : 'Franja reservada. Confirme el pago del adelanto para asegurarla.',
      );
    },

    /*
      EL 409 ES EL ERROR ESPERADO DE ESTA OPERACION y merece su propio texto. El
      filtro del backend lo genericiza —«la operacion entra en conflicto con el
      estado actual del recurso»—, que a un paciente no le dice nada. Aqui se
      traduce a la unica accion que le queda: elegir otra hora.
    */
    onError: (error: unknown) => {
      const mensaje = mensajeParaUsuario(error);
      const esConflicto =
        typeof error === 'object' &&
        error !== null &&
        'status' in error &&
        (error as { status: number }).status === 409;

      toast.error(
        esConflicto
          ? 'Ese horario acaba de ocuparse. Elija otro, por favor.'
          : mensaje,
      );
    },
  });
}
