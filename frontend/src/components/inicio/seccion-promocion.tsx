import { Gift, Phone } from 'lucide-react';
import Image from 'next/image';

import { CLINICA, PROMOCION } from '@/lib/contenido/clinica';

/**
 * Promocion vigente. Si `PROMOCION` es `null`, la seccion no se pinta: una
 * oferta caducada en portada es peor que ninguna.
 */
export function SeccionPromocion() {
  if (PROMOCION === null) {
    return null;
  }

  return (
    <section aria-labelledby="titulo-promocion" className="px-4 pb-20 sm:px-6 sm:pb-24">
      <div className="relative mx-auto grid max-w-7xl overflow-hidden rounded-[2rem] bg-linear-to-br from-emerald-900 via-emerald-800 to-teal-800 lg:grid-cols-[1.1fr_1fr]">
        <div aria-hidden="true" className="pointer-events-none absolute -top-24 -left-24 size-80 rounded-full bg-emerald-400/20 blur-3xl" />

        <div className="relative p-8 sm:p-12 lg:p-14">
          <p className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-sm font-medium text-emerald-100 ring-1 ring-white/20">
            <Gift aria-hidden="true" className="size-4" />
            {PROMOCION.etiqueta}
          </p>
          <h2 id="titulo-promocion" className="mt-5 text-3xl font-bold tracking-tight text-white sm:text-4xl">
            {PROMOCION.titulo}
          </h2>
          <p className="mt-4 max-w-lg leading-relaxed text-emerald-50">{PROMOCION.descripcion}</p>
          <p className="mt-2 text-sm text-emerald-200">{PROMOCION.vigencia}</p>

          <div className="mt-8 flex flex-wrap gap-3">
            {CLINICA.telefonos.map((telefono) => (
              <a
                key={telefono.enlace}
                href={telefono.enlace}
                className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 font-semibold text-emerald-800 transition hover:bg-emerald-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <Phone aria-hidden="true" className="size-4" />
                {telefono.visible}
              </a>
            ))}
          </div>
        </div>

        {/*
          El anuncio se muestra ENTERO, sin recortar: es una pieza ya disenada
          con su propio texto, y cualquier encuadre parcial dejaba frases
          cortadas a la vista.
        */}
        <div className="relative flex items-center justify-center px-8 pb-10 sm:px-12 lg:py-12 lg:pr-14 lg:pl-0">
          <Image
            src={PROMOCION.imagen}
            alt={PROMOCION.altImagen}
            width={1024}
            height={1024}
            sizes="(min-width: 1024px) 420px, 90vw"
            className="w-full max-w-sm rotate-2 rounded-3xl shadow-2xl ring-4 shadow-emerald-950/50 ring-white/15 transition hover:rotate-0"
          />
        </div>
      </div>
    </section>
  );
}
