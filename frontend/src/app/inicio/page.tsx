'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { SeccionEquipo } from '@/components/equipo/seccion-equipo';
import { CabeceraDelPortal } from '@/components/inicio/cabecera-del-portal';
import { PieDelPortal } from '@/components/inicio/pie-del-portal';
import { Portada } from '@/components/inicio/portada';
import { SeccionPlataforma } from '@/components/inicio/seccion-plataforma';
import { SeccionPromocion } from '@/components/inicio/seccion-promocion';
import { SeccionServicios } from '@/components/inicio/seccion-servicios';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { cerrarSesion, obtenerPerfil, rutaInicialPara } from '@/lib/sesion';
import type { PerfilRespuesta } from '@/types/api';

/**
 * Portal de inicio: la primera pantalla tras el login, comun a TODOS los roles.
 *
 * Vive fuera de `(dashboard)` por la misma razon que el portal del paciente:
 * esa carcasa es la del personal, y aqui tambien entra el paciente. Tampoco va
 * en la raiz `/`, que sigue redirigiendo al login: el portal necesita saber
 * quien mira (para resaltar su modulo y enlazar su panel), asi que requiere
 * sesion.
 *
 * El perfil se pide solo para eso. NO es control de acceso —el contenido es
 * institucional y no sale del backend—, pero sin sesion no hay a donde enlazar
 * "Mi panel", y se devuelve al login igual que en el resto de pantallas.
 */
export default function PaginaInicio() {
  const router = useRouter();
  const [perfil, setPerfil] = useState<PerfilRespuesta | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const control = new AbortController();

    obtenerPerfil(control.signal)
      .then(setPerfil)
      .catch((causa: unknown) => {
        if (control.signal.aborted) {
          return;
        }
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

  const rutaDelPanel = rutaInicialPara(perfil.rol);

  return (
    <div className="min-h-dvh bg-white">
      <CabeceraDelPortal
        rutaDelPanel={rutaDelPanel}
        onCerrarSesion={() => {
          void cerrarSesion().finally(() => router.replace('/login'));
        }}
      />
      <main>
        <Portada rol={perfil.rol} rutaDelPanel={rutaDelPanel} />
        <SeccionServicios />
        {/*
          «Nuestro equipo»: perfiles publicos y catalogo de cada odontologo. El
          boton de reservar solo se ofrece al paciente; el personal ve el
          directorio, pero reservar desde el portal no es su flujo.
        */}
        <SeccionEquipo puedeReservar={perfil.rol === 'PACIENTE'} />
        <SeccionPlataforma rol={perfil.rol} />
        <SeccionPromocion />
      </main>
      <PieDelPortal />
    </div>
  );
}
