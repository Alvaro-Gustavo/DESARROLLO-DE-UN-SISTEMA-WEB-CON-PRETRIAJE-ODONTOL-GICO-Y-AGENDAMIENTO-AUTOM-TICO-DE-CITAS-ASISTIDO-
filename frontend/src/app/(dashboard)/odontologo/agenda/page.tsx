import type { Metadata } from 'next';

import { Suspense } from 'react';
import { MiAgendaOdontologo } from '@/components/agenda/mi-agenda-odontologo';

export const metadata: Metadata = {
  title: 'Mi agenda | Duodent',
};

/**
 * Agenda del odontologo: la misma `MultiAgenda` de recepcion en su vista
 * propia —una columna, sin selector de doctores, sin agendar ni cobrar—.
 *
 * El componente decide la vista por el ROL de la sesion, no por la ruta: si un
 * odontologo abre `/recepcion/agenda` ve exactamente esto. Y lo que no ve no
 * depende de ninguno de los dos: `GET /citas` ya no le devuelve citas ajenas.
 */
export default function PaginaMiAgenda() {
  return (
    <Suspense fallback={<p>Cargando agenda…</p>}>
      <MiAgendaOdontologo />
    </Suspense>
  );
}
