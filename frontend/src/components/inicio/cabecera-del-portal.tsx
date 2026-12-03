'use client';

import { LayoutDashboard, LogOut, Menu, Phone, X } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useState } from 'react';

import { CLINICA } from '@/lib/contenido/clinica';

/** Anclas de la propia pagina; el `id` de cada seccion las respalda. */
const ENLACES = [
  { href: '#inicio', texto: 'Inicio' },
  { href: '#servicios', texto: 'Servicios' },
  { href: '#plataforma', texto: 'Plataforma' },
  { href: '#contacto', texto: 'Contacto' },
] as const;

interface Props {
  /** Pantalla de trabajo del rol; la decide `rutaInicialPara`. */
  readonly rutaDelPanel: string;
  readonly onCerrarSesion: () => void;
}

/**
 * Cabecera fija del portal.
 *
 * En movil el menu se pliega tras un boton con `aria-expanded` y
 * `aria-controls`: el lector anuncia si esta abierto y a que region apunta.
 * Elegir un enlace lo cierra, porque si no el menu quedaria tapando la seccion
 * a la que se acaba de saltar.
 */
export function CabeceraDelPortal({ rutaDelPanel, onCerrarSesion }: Props) {
  const [abierto, setAbierto] = useState(false);
  const telefonoPrincipal = CLINICA.telefonos[0];

  return (
    <header className="sticky top-0 z-30 border-b border-gray-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-18 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <a href="#inicio" className="flex items-center gap-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700">
          <span className="grid size-11 place-items-center rounded-xl bg-linear-to-br from-[#dcf7eb] to-[#8fdcbd]">
            <Image src="/marca_icono.png" alt="" width={30} height={30} />
          </span>
          <span className="leading-none">
            <span className="block text-lg font-bold tracking-tight text-gray-900">
              {CLINICA.nombre}
            </span>
            <span className="block text-[0.65rem] font-semibold tracking-[0.2em] text-emerald-700 uppercase">
              Clinica dental
            </span>
          </span>
        </a>

        <nav aria-label="Secciones del portal" className="hidden lg:block">
          <ul className="flex items-center gap-8">
            {ENLACES.map((enlace) => (
              <li key={enlace.href}>
                <a
                  href={enlace.href}
                  className="text-sm font-medium text-gray-700 transition hover:text-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700"
                >
                  {enlace.texto}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex items-center gap-2 sm:gap-3">
          <a
            href={telefonoPrincipal.enlace}
            className="hidden items-center gap-3 border-l border-gray-200 pl-5 xl:flex"
          >
            <Phone aria-hidden="true" className="size-5 text-emerald-700" />
            <span className="leading-tight">
              <span className="block text-xs text-gray-600">Agenda tu cita</span>
              <span className="block font-semibold text-gray-900">
                {telefonoPrincipal.visible}
              </span>
            </span>
          </a>

          <Link
            href={rutaDelPanel}
            className="hidden items-center gap-2 rounded-full bg-emerald-700 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 sm:inline-flex"
          >
            <LayoutDashboard aria-hidden="true" className="size-4" />
            Mi panel
          </Link>

          <button
            type="button"
            onClick={onCerrarSesion}
            aria-label="Cerrar sesion"
            title="Cerrar sesion"
            className="grid size-10 place-items-center rounded-full text-gray-600 transition hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-emerald-700"
          >
            <LogOut aria-hidden="true" className="size-5" />
          </button>

          <button
            type="button"
            onClick={() => setAbierto((valor) => !valor)}
            aria-expanded={abierto}
            aria-controls="menu-del-portal"
            aria-label="Menu"
            className="grid size-10 place-items-center rounded-full text-gray-800 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-emerald-700 lg:hidden"
          >
            {abierto ? (
              <X aria-hidden="true" className="size-6" />
            ) : (
              <Menu aria-hidden="true" className="size-6" />
            )}
          </button>
        </div>
      </div>

      {abierto && (
        <nav
          id="menu-del-portal"
          aria-label="Secciones del portal"
          className="border-t border-gray-200 bg-white px-4 pb-4 lg:hidden"
        >
          <ul className="divide-y divide-gray-100">
            {ENLACES.map((enlace) => (
              <li key={enlace.href}>
                <a
                  href={enlace.href}
                  onClick={() => setAbierto(false)}
                  className="block py-3 font-medium text-gray-800"
                >
                  {enlace.texto}
                </a>
              </li>
            ))}
          </ul>
          <Link
            href={rutaDelPanel}
            className="mt-2 flex items-center justify-center gap-2 rounded-full bg-emerald-700 px-4 py-3 font-medium text-white sm:hidden"
          >
            <LayoutDashboard aria-hidden="true" className="size-4" />
            Ir a mi panel
          </Link>
        </nav>
      )}
    </header>
  );
}
