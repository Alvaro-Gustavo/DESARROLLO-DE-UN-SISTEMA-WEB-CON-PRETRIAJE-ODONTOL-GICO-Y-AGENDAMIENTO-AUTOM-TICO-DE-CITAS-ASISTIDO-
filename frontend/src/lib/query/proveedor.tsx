'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { Toaster } from '@/components/ui/sonner';
import { ErrorDeApi } from '@/lib/http/errores';

/**
 * Proveedor de estado de servidor para el panel del personal.
 *
 * UN CLIENTE POR RENDER DE SERVIDOR, UNO SOLO EN EL NAVEGADOR. Compartir el
 * cliente entre renders de servidor filtraria la cache de un usuario al
 * siguiente; crear uno nuevo en cada render del navegador tiraria la cache en
 * cada navegacion y convertiria `staleTime` en decorativo.
 */
let clienteDelNavegador: QueryClient | undefined;

function crearCliente(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        /**
         * 30 s. Es el minimo que pide la tarea y tiene sentido para un catalogo:
         * lo edita su propio dueño desde esta misma pantalla, asi que el cambio
         * llega por la mutacion —que actualiza la cache— y no por un refetch.
         */
        staleTime: 30_000,

        /**
         * NO SE REINTENTA UN 4xx, y es la regla importante de este bloque.
         *
         * El reintento por defecto de TanStack (3 veces) esta pensado para
         * fallos transitorios. Un 401 no es transitorio: el cliente HTTP ya
         * intento renovar la sesion antes de propagarlo, asi que reintentar
         * solo retrasa el envio al login. Un 403 y un 404 tampoco mejoran
         * repitiendolos: solo triplican la carga y el tiempo que el usuario
         * pasa mirando un spinner.
         */
        retry: (intentos: number, error: unknown) => {
          if (error instanceof ErrorDeApi && error.status < 500) {
            return false;
          }
          return intentos < 2;
        },

        // El backend es la fuente de verdad y la pestaña pudo estar horas
        // abierta: al volver a ella conviene comprobar, no asumir.
        refetchOnWindowFocus: true,
      },
      mutations: {
        // Una mutacion reintentada sola puede duplicar un alta. Si falla, lo
        // decide la persona.
        retry: false,
      },
    },
  });
}

function obtenerCliente(): QueryClient {
  if (typeof window === 'undefined') {
    return crearCliente();
  }
  clienteDelNavegador ??= crearCliente();
  return clienteDelNavegador;
}

export function ProveedorDeConsultas({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={obtenerCliente()}>
      {children}
      {/*
        `richColors` no es estetica: distingue exito de error por algo mas que
        el texto. El aviso tambien se anuncia por lector de pantalla, porque
        sonner emite en una region live (WCAG 2.2, criterio 4.1.3).
      */}
      <Toaster position="bottom-right" richColors closeButton />
    </QueryClientProvider>
  );
}
