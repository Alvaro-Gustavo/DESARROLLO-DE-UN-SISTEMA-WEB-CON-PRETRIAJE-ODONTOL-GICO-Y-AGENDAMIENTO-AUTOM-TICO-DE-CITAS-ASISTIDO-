'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { BellRingIcon, CheckCircle2Icon, Loader2Icon, WalletIcon } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { avisarPagoDeReserva } from '@/lib/api/pagos';
import { listarTratamientosOfertables } from '@/lib/api/reservas';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { adelantoDe, minutosRestantesDe } from '@/lib/validacion/reserva';
import type { CitaRespuesta } from '@/types/api';

import { TarjetaDePago } from './tarjeta-de-pago';

/**
 * Pagar el adelanto de una reserva DESDE «Mis citas», en cualquier momento del
 * plazo.
 *
 * ANTES SOLO SE PODIA AL RESERVAR: la tarjeta con el QR aparecia en el
 * resultado de la reserva y desaparecia al recargar, asi que quien no pagaba en
 * ese instante no tenia forma de pagar despues y acababa reservando otra hora.
 * Ahora cada reserva vigente lleva:
 *
 *   «Pagar adelanto»                el importe del 30% y el QR de la clinica.
 *   «Ya pague, avisar a recepcion»  pone la reserva en la campanita de
 *                                   recepcion para que verifique el pago. No la
 *                                   confirma: eso solo lo hace recepcion.
 *
 * El importe sale del catalogo del profesional, como en la reserva, para que
 * lo anunciado aqui y lo cobrado coincidan.
 */
export function PagoDeReserva({ cita }: { readonly cita: CitaRespuesta }) {
  const [abierto, setAbierto] = useState(false);

  const catalogo = useQuery({
    queryKey: ['portal', 'tratamientos', cita.doctorId],
    queryFn: ({ signal }) => listarTratamientosOfertables(cita.doctorId, signal),
    enabled: abierto,
    staleTime: 5 * 60_000,
  });

  const aviso = useMutation({ mutationFn: () => avisarPagoDeReserva(cita.id) });

  const vigente =
    cita.estado === 'RESERVADA' &&
    cita.reservaExpiraEn !== null &&
    minutosRestantesDe(cita.reservaExpiraEn) > 0;

  if (!vigente) {
    return null;
  }

  const tratamiento = catalogo.data?.items.find(
    (t) => t.id === cita.tipoTratamientoId,
  );

  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          aria-expanded={abierto}
          onClick={() => setAbierto((a) => !a)}
        >
          <WalletIcon aria-hidden="true" className="size-4" />
          {abierto ? 'Ocultar datos de pago' : 'Pagar adelanto'}
        </Button>

        {aviso.isSuccess ? (
          <p
            role="status"
            className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-900"
          >
            <CheckCircle2Icon aria-hidden="true" className="size-3.5" />
            Aviso enviado. Recepcion verificara el pago y confirmara su cita.
          </p>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={aviso.isPending}
            onClick={() => aviso.mutate()}
          >
            {aviso.isPending ? (
              <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <BellRingIcon aria-hidden="true" className="size-4" />
            )}
            Ya pague, avisar a recepcion
          </Button>
        )}
      </div>

      {aviso.isError && (
        <p role="alert" className="text-xs text-red-700">
          {mensajeParaUsuario(aviso.error)}
        </p>
      )}

      {abierto &&
        (catalogo.isPending ? (
          <p className="text-xs text-gray-600" aria-live="polite">
            Cargando el importe...
          </p>
        ) : tratamiento === undefined ? (
          <p className="text-xs text-gray-600">
            No se pudo calcular el importe. Consulte el monto en recepcion.
          </p>
        ) : (
          <TarjetaDePago
            adelanto={adelantoDe(tratamiento.precioBase) ?? tratamiento.precioBase}
            precioBase={tratamiento.precioBase}
            tratamiento={tratamiento.nombre}
          />
        ))}
    </div>
  );
}
