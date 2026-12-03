'use client';

import { CheckIcon } from 'lucide-react';

const PASOS = ['Profesional', 'Tratamiento', 'Fecha y hora', 'Pago QR'];

export function ProgresoReserva({ paso }: { readonly paso: number }) {
  return (
    <ol
      aria-label="Progreso de la reserva"
      className="mb-6 grid grid-cols-4 gap-1 sm:gap-3"
    >
      {PASOS.map((titulo, indice) => {
        const numero = indice + 1;
        return (
          <li
            key={titulo}
            aria-current={paso === numero ? 'step' : undefined}
            className={`border-t-4 pt-3 ${numero <= paso ? 'border-emerald-600 text-emerald-900' : 'border-slate-200 text-slate-500'}`}
          >
            <span className="flex flex-col items-center gap-2 text-center text-sm font-medium sm:flex-row sm:text-left">
              <span
                className={`grid size-7 shrink-0 place-items-center rounded-full ${numero <= paso ? 'bg-emerald-700 text-white' : 'bg-slate-100'}`}
              >
                {numero < paso ? (
                  <CheckIcon aria-hidden="true" className="size-4" />
                ) : (
                  numero
                )}
              </span>
              {titulo}
              <span className="sr-only">
                {numero < paso
                  ? ', completado'
                  : paso === numero
                    ? ', paso actual'
                    : ', pendiente'}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
