import type { Metadata } from 'next';

import { ReceptionAgendaView } from '@/components/agenda/reception-agenda-view';
import { Suspense } from 'react';

export const metadata: Metadata = {
  title: 'Agenda del consultorio | Duodent',
};

/**
 * Multi-agenda de recepcion.
 *
 * Server Component que no pide datos: la agenda es informacion de sesion y
 * viaja con cookies `HttpOnly` que el navegador adjunta solo a sus propias
 * peticiones. Resolverla en el servidor de Next obligaria a reenviar esas
 * cookies a mano, y una cabecera mal propagada ahi no falla: sirve la agenda de
 * otra persona.
 */
export default function PaginaAgenda() {
  return (
    <Suspense fallback={<p role="status">Cargando agenda…</p>}>
      <ReceptionAgendaView />
    </Suspense>
  );
}
