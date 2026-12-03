'use client';

import { QrCodeIcon, WalletIcon } from 'lucide-react';
import Image from 'next/image';

import { INSTRUCCION_DE_PAGO } from '@/lib/contenido/pago';
import { formatearImporte } from '@/lib/formato';
import { useQrDeCobro } from '@/lib/query/use-configuracion';
import { PORCENTAJE_DE_ADELANTO } from '@/lib/validacion/reserva';

/**
 * El cobro del adelanto: el importe exacto y el QR para pagarlo.
 *
 * EL IMPORTE SALE DE `adelantoDe`, la misma funcion que usa el servidor para el
 * asiento (RN-06). Lo que el paciente ve aqui y lo que recepcion confirma son el
 * mismo numero calculado por la misma regla.
 *
 * EL QR ES LA IMAGEN QUE RECEPCION SUBIO (`GET /configuracion/qr`), la que el
 * banco entrego a la clinica. Hasta el 2026-10-09 era `NEXT_PUBLIC_QR_PAGO`,
 * incrustada en el build: cambiar de cuenta exigia recompilar. Se pinta tal
 * cual, sin redibujarla: el QR del banco lleva dentro el formato EMVCo que las
 * apps bancarias reconocen, y la imagen original lo conserva intacto.
 *
 * SIN QR CONFIGURADO —o si no se pudo leer— NO SE PINTA UN SUSTITUTO: el aviso
 * dice a quien preguntar, que es lo unico util que puede hacer el paciente.
 */

interface Props {
  /** Importe ya calculado, en la notacion decimal de la API ("60.00"). */
  readonly adelanto: string;
  readonly precioBase: string;
  readonly tratamiento: string;
}

export function TarjetaDePago({ adelanto, precioBase, tratamiento }: Props) {
  const qr = useQrDeCobro();
  const qrUrl = qr.data?.qrUrl ?? null;

  return (
    <div className="overflow-hidden rounded-2xl border border-emerald-200 bg-white shadow-md shadow-emerald-900/5">
      <div className="bg-linear-to-r from-emerald-600 to-teal-500 px-5 py-4 text-white">
        <p className="flex items-center gap-2 text-sm font-medium text-emerald-50">
          <WalletIcon aria-hidden="true" className="size-4" />
          Adelanto del {PORCENTAJE_DE_ADELANTO}% · {tratamiento}
        </p>
        <p className="mt-1 text-3xl font-bold tabular-nums">
          {formatearImporte(adelanto)}
        </p>
        <p className="mt-0.5 text-xs text-emerald-50">
          de {formatearImporte(precioBase)}. El resto se paga en la consulta.
        </p>
      </div>

      <div className="flex flex-col items-center gap-4 p-5 sm:flex-row sm:items-start">
        {qr.isPending ? (
          <div
            aria-label="Cargando el QR de cobro"
            className="size-[194px] shrink-0 animate-pulse rounded-xl bg-gray-100"
          />
        ) : qrUrl !== null ? (
          <div className="relative size-[194px] shrink-0 overflow-hidden rounded-xl border border-gray-200 bg-white">
            <Image
              src={qrUrl}
              alt="QR de cobro de la clinica"
              fill
              /* La sirve el backend por el proxy de `/uploads`. */
              unoptimized
              sizes="194px"
              className="object-contain p-2"
            />
          </div>
        ) : (
          <div
            role="note"
            className="flex size-[194px] shrink-0 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-amber-300 bg-amber-50 p-4 text-center"
          >
            <QrCodeIcon aria-hidden="true" className="size-8 text-amber-700" />
            <p className="text-xs text-amber-900">
              El QR de cobro aun no esta configurado. Pida los datos de pago en
              recepcion.
            </p>
          </div>
        )}

        <p className="text-sm leading-relaxed text-gray-700">
          {INSTRUCCION_DE_PAGO}
        </p>
      </div>
    </div>
  );
}
