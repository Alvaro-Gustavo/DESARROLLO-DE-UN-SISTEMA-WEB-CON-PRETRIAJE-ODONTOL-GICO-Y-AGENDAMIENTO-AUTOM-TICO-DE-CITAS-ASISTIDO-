'use client';

import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';

import { obtenerPaciente } from '@/lib/api/recepcion';
import { listarCatalogoDeDoctor } from '@/lib/api/tratamientos';
import { claves } from '@/lib/query/claves';
import type { CitaRespuesta } from '@/types/api';

/**
 * Nombres de paciente y de tratamiento, y precio base, para un conjunto de citas.
 *
 * EXTRAIDO DE `MultiAgenda` el 2026-10-08, cuando el panel de recepcion paso a
 * confirmar cobros desde su widget de «Pendientes de cobro»: los dos necesitan lo
 * mismo para el mismo dialogo, y dos copias de esta resolucion acabarian
 * divergiendo en el importe que se le muestra a quien cobra.
 *
 * SOLO DATOS ADMINISTRATIVOS. Nombre, tratamiento y precio son lo que recepcion
 * necesita para cobrar; nada de lo que aqui se pide es clinico, y el triaje que
 * el backend reserva al odontologo no viaja en `CitaRespuesta` para este rol.
 *
 * Pacientes uno a uno —el padron entero no cabe en una pagina— y el catalogo
 * COMPLETO de cada doctor, no solo lo ofertable: una cita puede apuntar a un
 * tratamiento ya retirado, y dejarla sin nombre por eso seria esconder
 * informacion que existe. Cada respuesta queda en cache con su propia clave.
 */
export function useDatosDeMostrador(
  citas: readonly CitaRespuesta[],
  idsDeDoctores: readonly string[],
) {
  const idsDePacientes = useMemo(
    () => [...new Set(citas.map((cita) => cita.pacienteId))],
    [citas],
  );

  const consultasDePacientes = useQueries({
    queries: idsDePacientes.map((id) => ({
      queryKey: claves.paciente(id),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        obtenerPaciente(id, signal),
      staleTime: 5 * 60_000,
      retry: false,
    })),
  });

  const consultasDeCatalogos = useQueries({
    queries: idsDeDoctores.map((doctorId) => ({
      queryKey: claves.catalogoDeDoctor(doctorId),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        listarCatalogoDeDoctor(doctorId, signal),
      staleTime: 5 * 60_000,
      retry: false,
    })),
  });

  const nombrePorPaciente = useMemo(() => {
    const mapa = new Map<string, string>();
    consultasDePacientes.forEach((consulta, indice) => {
      const id = idsDePacientes[indice];
      if (id !== undefined && consulta.data !== undefined) {
        mapa.set(id, consulta.data.nombreCompleto);
      }
    });
    return mapa;
  }, [consultasDePacientes, idsDePacientes]);

  const { nombrePorTratamiento, precioPorTratamiento } = useMemo(() => {
    const nombres = new Map<string, string>();
    /*
      El precio sale del MISMO catalogo ya traido, sin una peticion mas. Es una
      ayuda para quien cobra, no la fuente de verdad: el importe que se asienta lo
      calcula el servidor.
    */
    const precios = new Map<string, string>();
    for (const consulta of consultasDeCatalogos) {
      for (const tipo of consulta.data?.items ?? []) {
        nombres.set(tipo.id, tipo.nombre);
        precios.set(tipo.id, tipo.precioBase);
      }
    }
    return { nombrePorTratamiento: nombres, precioPorTratamiento: precios };
  }, [consultasDeCatalogos]);

  return { nombrePorPaciente, nombrePorTratamiento, precioPorTratamiento };
}
