'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { Campanita } from '@/components/notificaciones/campanita';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { ProveedorDeConsultas } from '@/lib/query/proveedor';
import { cerrarSesion, obtenerPerfil } from '@/lib/sesion';
import type { PerfilRespuesta } from '@/types/api';

/**
 * Carcasa comun del panel del personal.
 *
 * Resuelve la identidad UNA vez y la reparte, en lugar de que cada pantalla
 * vuelva a pedir `/perfil`.
 *
 * NO ES UN CONTROL DE ACCESO, y conviene decirlo aqui para que nadie lo tome por
 * uno: quien autoriza es el backend, en sus guards globales y otra vez dentro de
 * cada caso de uso. Esto solo evita renderizar una pantalla que igualmente
 * llegaria vacia con un 401 o un 403. Si alguien saltara esta comprobacion, no
 * obtendria ni un dato.
 */
export default function LayoutPanel({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [perfil, setPerfil] = useState<PerfilRespuesta | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // AbortController para no llamar a setState si el usuario navega antes de
    // que responda: seria una actualizacion sobre un componente ya desmontado.
    const control = new AbortController();

    obtenerPerfil(control.signal)
      .then(setPerfil)
      .catch((causa: unknown) => {
        if (control.signal.aborted) {
          return;
        }
        // El cliente ya intento renovar la sesion antes de llegar aqui. Si aun
        // asi falla, la sesion termino de verdad.
        router.replace('/login');
        setError(mensajeParaUsuario(causa));
      });

    return () => control.abort();
  }, [router]);

  // ESTADO DE CARGA.
  if (perfil === null && error === null) {
    return (
      <output
        aria-live="polite"
        className="flex min-h-dvh items-center justify-center bg-white text-gray-600"
      >
        Cargando su sesion...
      </output>
    );
  }

  // ESTADO DE ERROR. Se muestra mientras la redireccion al login ocurre.
  if (perfil === null) {
    return (
      <p
        role="alert"
        className="flex min-h-dvh items-center justify-center bg-white px-4 text-red-700"
      >
        {error}
      </p>
    );
  }

  return (
    // El proveedor envuelve SOLO el panel del personal, no la aplicacion
    // entera: el login y el portal del paciente no consultan estado de
    // servidor cacheado, y montar ahi un QueryClient seria cargar una cache
    // que nadie va a leer.
    <ProveedorDeConsultas>
      {/*
        Fondo con un degradado MUY suave de la marca, para que ningun panel se
        lea como una hoja en blanco. Al imprimir se anula: el reporte clinico
        sale sobre blanco y sin la cabecera de navegacion (`print:hidden`).
      */}
      <div className="min-h-dvh bg-linear-to-b from-emerald-50/70 via-white to-white print:bg-none print:bg-white">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-emerald-100 bg-white/85 px-6 py-3 backdrop-blur print:hidden">
          <span className="flex items-center gap-2 font-semibold text-gray-800">
            <span
              aria-hidden="true"
              className="grid size-7 place-items-center rounded-lg bg-linear-to-br from-emerald-600 to-teal-500 text-xs font-bold text-white shadow-sm"
            >
              D
            </span>
            Duodent
          </span>
          <div className="flex items-center gap-4">
            {perfil.rol === 'RECEPCIONISTA' && <Campanita recepcion />}
            {perfil.rol === 'ODONTOLOGO' && <Campanita odontologo />}
            <Link
              href="/inicio"
              className="rounded-md px-3 py-1 text-sm text-gray-800 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              Inicio
            </Link>
            {/* Verificacion en dos pasos (todos los roles). */}
            <Link
              href="/seguridad"
              className="rounded-md px-3 py-1 text-sm text-gray-800 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              Seguridad
            </Link>
            <span className="text-sm text-gray-600">{perfil.rol}</span>
            <button
              type="button"
              onClick={() => {
                void cerrarSesion().finally(() => router.replace('/login'));
              }}
              className="rounded-md border border-gray-400 px-3 py-1 text-sm text-gray-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              Cerrar sesion
            </button>
          </div>
        </header>
        <main className="px-6 py-8 print:p-0">{children}</main>
      </div>
    </ProveedorDeConsultas>
  );
}
