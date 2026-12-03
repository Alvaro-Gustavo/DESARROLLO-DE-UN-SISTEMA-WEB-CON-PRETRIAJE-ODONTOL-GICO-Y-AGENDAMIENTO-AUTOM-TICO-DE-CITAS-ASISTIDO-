import type { Metadata } from 'next';

import { PanelDeJornada } from '@/components/horarios/panel-de-jornada';

export const metadata: Metadata = {
  title: 'Mi jornada laboral | Duodent',
};

/**
 * Jornada laboral, excepciones y disponibilidad del odontologo (RF-18, RF-06).
 *
 * Igual que el resto del panel, es un Server Component que no pide nada: los datos
 * son propios de la sesion y viajan con cookies `HttpOnly` que el navegador adjunta
 * solo a sus peticiones. Pedirlos desde el servidor de Next obligaria a reenviar
 * esas cookies a mano, y una cabecera mal propagada ahi no falla — sirve los datos
 * de otra persona.
 *
 * Esta pantalla cierra el hueco que la fase 2 dejo abierto: las 6 rutas del modulo
 * de horarios existian desde el 2026-10-05 sin una sola linea de cliente.
 */
export default function PaginaJornada() {
  return <PanelDeJornada />;
}
