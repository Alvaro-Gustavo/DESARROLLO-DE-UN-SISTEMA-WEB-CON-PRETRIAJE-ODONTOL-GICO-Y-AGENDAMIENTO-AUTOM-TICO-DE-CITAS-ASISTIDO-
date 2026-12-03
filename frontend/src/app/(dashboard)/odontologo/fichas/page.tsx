import type { Metadata } from 'next';

import { HistorialClinico } from '@/components/clinico/historial-clinico';

export const metadata: Metadata = {
  title: 'Historial clinico | Duodent',
  /*
    `robots: noindex` aunque la aplicacion no sea publica ni tenga sitemap: es
    dato de salud, y una cabecera de mas cuesta nada frente a un indexado
    accidental si alguna vez se expone tras un proxy mal configurado.
  */
  robots: { index: false, follow: false },
};

/**
 * Historial clinico y odontograma FDI.
 *
 * Server Component que no pide nada, y aqui la razon pesa mas que en las otras
 * pantallas: estos datos son categoria especial (salud). Resolverlos en el
 * servidor de Next obligaria a reenviar a mano las cookies `HttpOnly` de la
 * sesion, y una cabecera mal propagada ahi no produce un error visible — sirve
 * el historial clinico de otra persona.
 *
 * El cliente pide con las credenciales del navegador; el servidor entrega la
 * carcasa.
 */
export default function PaginaFichasClinicas() {
  return <HistorialClinico />;
}
