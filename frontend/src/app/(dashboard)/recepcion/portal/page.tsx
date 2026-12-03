import type { Metadata } from 'next';

import { GestorDeServicios } from '@/components/portal-cms/gestor-de-servicios';

export const metadata: Metadata = {
  title: 'Contenido del portal | Duodent',
};

/**
 * Gestor de contenidos del portal (RECEPCIONISTA, SUPERADMIN).
 *
 * Sin pedir nada desde el servidor, igual que la agenda y la caja: la lista de
 * servicios depende del rol de la sesion, y el componente la pide con las
 * cookies del navegador. Prerenderizarla en el servidor exigiria reenviar la
 * cookie de sesion desde Next y no aportaria nada — el panel no es una pagina
 * indexable.
 */
export default function PaginaContenidoDelPortal() {
  return <GestorDeServicios />;
}
