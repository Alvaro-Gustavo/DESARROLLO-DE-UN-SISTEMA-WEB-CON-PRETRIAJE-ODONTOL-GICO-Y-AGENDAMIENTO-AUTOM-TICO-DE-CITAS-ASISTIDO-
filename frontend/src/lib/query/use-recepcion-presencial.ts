'use client';
import { useQuery } from '@tanstack/react-query';
import { consultarHuecosRecepcion } from '@/lib/api/recepcion-presencial';

export function useHuecosRecepcion(
  doctorId: string | undefined,
  fecha: string | undefined,
  duracion: number | undefined,
  verificado: boolean,
) {
  return useQuery({
    queryKey: ['recepcion', 'huecos', doctorId, fecha, duracion, verificado],
    queryFn: ({ signal }) =>
      consultarHuecosRecepcion(
        doctorId!,
        fecha!,
        duracion!,
        verificado,
        signal,
      ),
    enabled: !!doctorId && !!fecha && !!duracion,
    staleTime: 15_000,
  });
}
