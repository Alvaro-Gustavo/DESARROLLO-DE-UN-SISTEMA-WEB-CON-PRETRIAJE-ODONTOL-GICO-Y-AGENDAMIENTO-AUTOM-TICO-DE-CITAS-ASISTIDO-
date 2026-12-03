import type { Metadata } from 'next';

import { CatalogoTratamientos } from '@/components/tratamientos/catalogo-tratamientos';

export const metadata: Metadata = {
  title: 'Catalogo de tratamientos | Duodent',
};

/**
 * Catalogo de tratamientos del odontologo.
 *
 * La pagina es un Server Component que no pide nada: los datos son propios de la
 * sesion y viajan con cookies `HttpOnly` que el navegador adjunta solo a sus
 * peticiones. Pedirlos desde el servidor de Next obligaria a reenviar esas
 * cookies a mano, y una cabecera mal propagada ahi no falla — sirve los datos
 * de otra persona.
 *
 * El cliente pide, cachea y revalida. El servidor solo entrega la carcasa.
 */
export default function PaginaCatalogoTratamientos() {
  return <CatalogoTratamientos />;
}
