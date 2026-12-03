'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import { api } from '@/lib/http/cliente';

interface EstadoRegistro {
  correo: boolean;
  facebook: boolean;
  facebookPendiente: boolean;
}

const MENSAJES_FACEBOOK = new Map([
  ['cancelado', 'Cancelaste el acceso con Facebook.'],
  ['desactivado', 'El acceso con Facebook no está disponible en este momento.'],
  ['solo-pacientes', 'El acceso con Facebook está disponible para pacientes.'],
  ['error', 'No pudimos iniciar sesión con Facebook. Inténtalo de nuevo.'],
]);

export function useEstadoRegistro() {
  const [estado, setEstado] = useState<EstadoRegistro | 'error' | null>(null);
  useEffect(() => {
    const control = new AbortController();
    api
      .get<EstadoRegistro>('/auth/registro/estado', control.signal)
      .then(setEstado)
      .catch(() => {
        if (!control.signal.aborted) setEstado('error');
      });
    return () => control.abort();
  }, []);
  return estado;
}

export function BotonDeFacebook({
  children,
  disponible = true,
}: {
  children: React.ReactNode;
  disponible?: boolean;
}) {
  const contenido = (
    <>
      <span aria-hidden="true" className="grid size-5 place-items-center rounded-full bg-blue-700 text-base leading-none font-bold text-white">
        f
      </span>
      {children}
    </>
  );
  const base = 'flex w-full items-center justify-center gap-3 rounded-full border px-5 py-2.5 text-center font-medium';

  if (!disponible) {
    return (
      <button type="button" disabled className={`${base} border-gray-200 bg-gray-50 text-gray-600`}>
        {contenido}
      </button>
    );
  }

  return (
    <a
      href="/auth/facebook"
      className={`${base} border-gray-300 bg-white text-gray-800 shadow-sm hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700`}
    >
      {contenido}
    </a>
  );
}

export function AccesoConFacebook() {
  const estado = useEstadoRegistro();
  const resultado = useSearchParams().get('facebook');
  const aviso = resultado ? MENSAJES_FACEBOOK.get(resultado) : undefined;
  const disponible = estado !== null && estado !== 'error' && estado.facebook;

  return (
    <>
      {aviso && (
        <p
          role="alert"
          className="mb-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          {aviso}
        </p>
      )}
      <div className="text-center">
        <BotonDeFacebook disponible={disponible}>Continuar con Facebook</BotonDeFacebook>
        {estado !== null && !disponible && (
          <p className="mt-1.5 text-xs text-gray-600">
            {estado === 'error'
              ? 'No pudimos comprobar la disponibilidad de Facebook.'
              : 'Facebook no está configurado en este entorno.'}
          </p>
        )}
      </div>
    </>
  );
}
