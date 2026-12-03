import { ArrowRight, LayoutDashboard, MapPin, Phone } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';

import { CLINICA, NOMBRE_DE_ROL } from '@/lib/contenido/clinica';
import type { RolUsuario } from '@/types/api';

interface Props {
  readonly rol: RolUsuario;
  readonly rutaDelPanel: string;
}

/**
 * Portada: foto de la clinica con un velo esmeralda y, superpuestas a su borde
 * inferior, tres tarjetas de accion rapida.
 *
 * EL TEXTO VA A LA IZQUIERDA, al reves que en la referencia de diseno. En
 * `ambiente_principal.jpg` el rotulo iluminado "Duo Dent" esta a la derecha; un
 * bloque de texto encima lo taparia. El velo es denso a la izquierda (donde se
 * lee) y se aclara hacia la derecha (donde se ve el rotulo).
 *
 * CONTRASTE: en la zona de lectura el velo es `emerald-950` (#022c22) al
 * 80-92%, asi que lo que hay detras del texto es casi ese color (blanco sobre
 * #022c22: 15.2:1). Medido pixel a pixel sobre la foto real, el peor punto de
 * la zona de texto deja el blanco en 5.2:1 (minimo AA: 4.5:1).
 */
export function Portada({ rol, rutaDelPanel }: Props) {
  return (
    <section id="inicio" className="relative scroll-mt-18">
      <div className="relative isolate min-h-[34rem] overflow-hidden sm:min-h-[38rem] lg:min-h-[42rem]">
        <Image
          src="/ambiente_principal.jpg"
          alt="Sala de espera de la clinica Duo Dent"
          fill
          preload
          sizes="100vw"
          className="-z-20 object-cover object-[70%_50%]"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-linear-to-b from-emerald-950/90 via-emerald-950/80 to-emerald-900/70 md:bg-linear-to-r md:from-emerald-950/92 md:via-emerald-900/75 md:to-teal-800/25"
        />

        <div className="mx-auto max-w-7xl px-4 pt-16 pb-44 sm:px-6 sm:pt-20 lg:pt-28 lg:pb-52">
          <div className="max-w-2xl">
            <p className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-sm font-medium text-emerald-100 ring-1 ring-white/20 backdrop-blur">
              <span className="size-1.5 rounded-full bg-emerald-300" />
              Bienvenido · {NOMBRE_DE_ROL[rol]}
            </p>
            <h1 className="mt-5 text-4xl leading-[1.1] font-bold tracking-tight text-balance text-white sm:text-5xl lg:text-6xl">
              Te ayudamos a recuperar tu mejor sonrisa
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-emerald-50/90 sm:text-lg">
              En {CLINICA.nombre} combinamos especialistas, equipamiento moderno
              y una plataforma digital que acompana cada paso de tu tratamiento:
              desde la primera cita hasta el ultimo control.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href={rutaDelPanel}
                className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 font-semibold text-emerald-800 shadow-lg shadow-emerald-950/30 transition hover:bg-emerald-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                Ir a mi panel
                <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
              <a
                href="#servicios"
                className="inline-flex items-center rounded-full px-6 py-3 font-semibold text-white ring-1 ring-white/60 transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                Ver servicios
              </a>
            </div>
          </div>
        </div>
      </div>

      {/*
        TARJETAS RAPIDAS. Suben sobre la foto con margen negativo. Cada una es
        una accion concreta; la de telefono usa enlaces `tel:` para que en el
        movil se marque con un toque.
      */}
      <div className="relative z-10 mx-auto -mt-36 max-w-7xl px-4 sm:px-6 lg:-mt-40">
        <ul className="grid overflow-hidden rounded-3xl bg-emerald-800/95 shadow-2xl shadow-emerald-950/30 ring-1 ring-white/10 backdrop-blur md:grid-cols-3">
          <li className="border-white/15 p-6 max-md:border-b md:border-r lg:p-8">
            <h2 className="text-lg font-semibold text-white">Agenda tu cita</h2>
            <div className="mt-4 flex gap-4">
              <Phone aria-hidden="true" className="mt-0.5 size-8 shrink-0 text-emerald-200" strokeWidth={1.5} />
              <div>
                <p className="text-sm text-emerald-100">Llamanos o escribenos</p>
                <p className="mt-1 flex flex-wrap gap-x-3 text-lg font-semibold text-white">
                  {CLINICA.telefonos.map((telefono) => (
                    <a key={telefono.enlace} href={telefono.enlace} className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-white">
                      {telefono.visible}
                    </a>
                  ))}
                </p>
              </div>
            </div>
          </li>

          <li className="border-white/15 p-6 max-md:border-b md:border-r lg:p-8">
            <h2 className="text-lg font-semibold text-white">Visitanos</h2>
            <div className="mt-4 flex gap-4">
              <MapPin aria-hidden="true" className="mt-0.5 size-8 shrink-0 text-emerald-200" strokeWidth={1.5} />
              <address className="not-italic">
                <p className="text-sm text-emerald-100">{CLINICA.direccion.zona}</p>
                <p className="mt-1 text-lg font-semibold text-white">{CLINICA.direccion.calle}</p>
              </address>
            </div>
          </li>

          <li className="p-6 lg:p-8">
            <h2 className="text-lg font-semibold text-white">Tu plataforma</h2>
            <div className="mt-4 flex gap-4">
              <LayoutDashboard aria-hidden="true" className="mt-0.5 size-8 shrink-0 text-emerald-200" strokeWidth={1.5} />
              <div>
                <p className="text-sm text-emerald-100">Acceso: {NOMBRE_DE_ROL[rol]}</p>
                <Link
                  href={rutaDelPanel}
                  className="mt-1 inline-flex items-center gap-1.5 text-lg font-semibold text-white underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-white"
                >
                  Abrir mi panel
                  <ArrowRight aria-hidden="true" className="size-4" />
                </Link>
              </div>
            </div>
          </li>
        </ul>
      </div>
    </section>
  );
}
