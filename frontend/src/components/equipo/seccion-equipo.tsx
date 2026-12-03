'use client';

import { CatalogoDelProfesional } from './catalogo-del-profesional';
import { TarjetaDeProfesional } from './tarjeta-de-profesional';
import { useEquipoPublico } from '@/lib/query/use-catalogo';

/**
 * Seccion «Nuestro equipo» de la pagina de inicio.
 *
 * Lee `GET /portal/equipo`, que es publico y ya viene recortado: perfil y
 * tratamientos ofertables, sin precios. SI FALLA O NO HAY NADIE, LA SECCION NO SE
 * PINTA: una portada con un hueco de error donde deberia estar el equipo se ve
 * peor que no tener la seccion. Es el mismo criterio que la vitrina.
 */
export function SeccionEquipo({
  puedeReservar,
}: {
  readonly puedeReservar: boolean;
}) {
  const equipo = useEquipoPublico();
  const profesionales = equipo.data ?? [];

  if (profesionales.length === 0) {
    return null;
  }

  return (
    <section
      id="equipo"
      aria-labelledby="titulo-equipo"
      className="scroll-mt-18 bg-linear-to-b from-white to-[#f2fbf7] py-20 sm:py-24"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-sm font-semibold tracking-widest text-emerald-700 uppercase">
            Nuestro equipo
          </p>
          <h2
            id="titulo-equipo"
            className="mt-3 text-3xl font-bold tracking-tight text-gray-900 sm:text-4xl"
          >
            Profesionales que te acompanan
          </h2>
          <p className="mt-4 text-base text-gray-600">
            Conoce a cada especialista y lo que ofrece.
            {puedeReservar
              ? ' Elige un tratamiento y reserva directamente con el o ella.'
              : ''}
          </p>
        </div>

        <ul className="mt-14 grid list-none gap-6 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {profesionales.map((profesional) => (
            <li key={profesional.id}>
              <TarjetaDeProfesional
                nombrePublico={profesional.nombrePublico}
                especialidadEtiqueta={profesional.especialidadEtiqueta}
                descripcionCorta={profesional.descripcionCorta}
                fotoUrl={profesional.fotoUrl}
              >
                <CatalogoDelProfesional
                  profesional={profesional}
                  puedeReservar={puedeReservar}
                />
              </TarjetaDeProfesional>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
