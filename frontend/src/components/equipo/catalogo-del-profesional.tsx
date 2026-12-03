import { CalendarPlusIcon, ChevronDownIcon, ClockIcon } from 'lucide-react';
import Link from 'next/link';

import { formatearDuracion } from '@/lib/formato';
import type { ProfesionalPublico } from '@/types/api';

/**
 * El catalogo de un profesional, desplegable bajo su tarjeta.
 *
 * `<details>`/`<summary>` NATIVOS como acordeon: abren con teclado, anuncian su
 * estado al lector de pantalla y no necesitan JavaScript ni un componente mas.
 *
 * «SOLICITAR SERVICIO» ES UN ENLACE PROFUNDO, no un boton con logica:
 *
 *   /portal-paciente?profesionalId=<doctor>&tratamientoId=<tratamiento>#reservar-cita
 *
 * La reserva lee esos dos parametros y arranca con los pasos 1 y 2 hechos. Ser
 * un enlace de verdad permite abrirlo en otra pestana o compartirlo. Lo que el
 * enlace NO hace es autorizar nada: el backend vuelve a comprobar al reservar
 * que el tratamiento es de ese profesional y sigue en oferta.
 */
export const enlaceDeReserva = (
  profesionalId: string,
  tratamientoId: string,
): string =>
  `/portal-paciente?${new URLSearchParams({ profesionalId, tratamientoId }).toString()}#reservar-cita`;

interface Props {
  readonly profesional: ProfesionalPublico;
  /**
   * Solo un paciente reserva desde el portal. Al personal se le muestra el
   * catalogo, pero no un boton que le llevaria a una pantalla que no es suya.
   */
  readonly puedeReservar: boolean;
}

export function CatalogoDelProfesional({ profesional, puedeReservar }: Props) {
  const tratamientos = profesional.tratamientos;

  return (
    <details className="group mt-4 rounded-2xl border border-emerald-100 bg-emerald-50/50 open:bg-white">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-2xl px-4 py-3 text-sm font-semibold text-emerald-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 [&::-webkit-details-marker]:hidden">
        Catalogo de tratamientos
        <span className="flex items-center gap-2 text-xs font-medium text-emerald-800">
          {tratamientos.length}
          <ChevronDownIcon
            aria-hidden="true"
            className="size-4 transition group-open:rotate-180"
          />
        </span>
      </summary>

      {tratamientos.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-gray-600">
          Este profesional todavia no publico tratamientos.
        </p>
      ) : (
        <ul className="list-none space-y-2 px-3 pb-3">
          {tratamientos.map((tratamiento) => (
            <li
              key={tratamiento.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-100 bg-white p-3"
            >
              <span className="min-w-0">
                <span className="block text-sm font-medium text-gray-900">
                  {tratamiento.nombre}
                </span>
                <span className="mt-0.5 flex items-center gap-1 text-xs text-gray-600">
                  <ClockIcon aria-hidden="true" className="size-3.5" />
                  {formatearDuracion(tratamiento.duracionMinutos)}
                </span>
              </span>
              {puedeReservar ? (
                <Link
                  href={enlaceDeReserva(profesional.id, tratamiento.id)}
                  aria-label={`Solicitar servicio: ${tratamiento.nombre}`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                >
                  <CalendarPlusIcon aria-hidden="true" className="size-3.5" />
                  Solicitar servicio
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
