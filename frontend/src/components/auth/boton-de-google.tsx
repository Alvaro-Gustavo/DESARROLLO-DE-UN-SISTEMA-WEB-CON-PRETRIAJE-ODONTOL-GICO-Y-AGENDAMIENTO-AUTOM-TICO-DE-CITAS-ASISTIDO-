'use client';

import { useEffect, useState } from 'react';

import { api } from '@/lib/http/cliente';

/** Inicia la autorización de Google cuando el servidor la tiene habilitada. */
export function BotonDeGoogle() {
  // Una sola consulta y sin cache: la pantalla de login no esta dentro del
  // proveedor de React Query, y montar uno para esto seria desproporcionado.
  const [habilitado, setHabilitado] = useState<boolean | 'error' | null>(null);

  useEffect(() => {
    const control = new AbortController();
    api
      .get<{ habilitado: boolean }>('/auth/google/estado', control.signal)
      .then((estado) => {
        if (!control.signal.aborted) setHabilitado(estado.habilitado === true);
      })
      .catch(() => {
        if (!control.signal.aborted) setHabilitado('error');
      });
    return () => control.abort();
  }, []);

  if (habilitado !== true) {
    return (
      <div className="text-center">
        <button
          type="button"
          disabled
          className="flex w-full items-center justify-center gap-3 rounded-full border border-gray-200 bg-gray-50 px-5 py-2.5 font-medium text-gray-600"
        >
          <LogoDeGoogle />
          Continuar con Google
        </button>
        {habilitado !== null && (
          <p className="mt-1.5 text-xs text-gray-600">
            {habilitado === 'error'
              ? 'No pudimos comprobar la disponibilidad de Google.'
              : 'Google no está configurado en este entorno.'}
          </p>
        )}
      </div>
    );
  }

  return (
    <div>
      <a
        href="/auth/google"
        className="flex w-full items-center justify-center gap-3 rounded-full border border-gray-300 bg-white px-6 py-2.5 font-medium text-gray-800 shadow-sm transition hover:bg-gray-50 hover:shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
      >
        <LogoDeGoogle />
        Continuar con Google
      </a>
      <p className="mt-2 text-center text-xs text-gray-500">
        Para pacientes. Si es tu primera vez, completa tu perfil antes de ingresar.
      </p>
    </div>
  );
}

/** La «G» de Google en sus cuatro colores (pauta de marca para el boton). */
function LogoDeGoogle() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="size-5">
      <path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
      />
      <path
        fill="#FF3D00"
        d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"
      />
    </svg>
  );
}
