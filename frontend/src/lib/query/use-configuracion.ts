'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { obtenerQrDeCobro, subirQrDeCobro } from '@/lib/api/configuracion';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { claves } from '@/lib/query/claves';

/**
 * El QR de cobro vigente.
 *
 * CACHE CORTA (30 s), no los cinco minutos de la vitrina: es la cuenta a la que
 * paga el paciente. Si recepcion lo cambia, quien esta a punto de pagar debe
 * ver el nuevo en cuanto vuelva a la pestana, no dentro de cinco minutos.
 */
export function useQrDeCobro() {
  return useQuery({
    queryKey: claves.qrDeCobro(),
    queryFn: ({ signal }) => obtenerQrDeCobro(signal),
    staleTime: 30_000,
  });
}

export function useSubirQrDeCobro() {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: (archivo: File) => subirQrDeCobro(archivo),

    onSuccess: (qr) => {
      clienteDeConsultas.setQueryData(claves.qrDeCobro(), qr);
      toast.success('QR de cobro actualizado.', {
        description: 'Los pacientes ya ven el nuevo en el paso de pago.',
      });
    },

    onError: (error: unknown) => {
      toast.error('No se pudo guardar el QR', {
        description: mensajeParaUsuario(error),
      });
    },
  });
}
