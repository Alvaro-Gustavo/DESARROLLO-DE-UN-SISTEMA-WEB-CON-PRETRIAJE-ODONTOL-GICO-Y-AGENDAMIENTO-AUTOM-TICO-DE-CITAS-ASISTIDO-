import type { Metadata } from 'next';

import { BandejaDeReprogramaciones } from '@/components/reprogramaciones/bandeja-de-reprogramaciones';

export const metadata: Metadata = {
  title: 'Solicitudes de cambio de fecha | Duodent',
};

/**
 * Bandeja de reprogramaciones (RECEPCIONISTA, SUPERADMIN).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * LA RUTA ES `/recepcion/reprogramaciones` Y NO `/reprogramaciones`
 * ────────────────────────────────────────────────────────────────────────────
 *
 * No es solo coherencia con el grupo del rol: es que `/reprogramaciones` es el
 * prefijo que el proxy de `next.config.ts` reenvia al backend, y los rewrites se
 * devuelven como array —que Next trata como `afterFiles`, evaluados DESPUES del
 * sistema de archivos—. Una pagina ahi ganaria, y el `GET /reprogramaciones` del
 * navegador recibiria su HTML donde el cliente espera JSON: un error de parseo
 * muy lejos de la causa.
 *
 * Es exactamente el problema que el Modulo 6 estuvo a punto de crear con
 * `/triaje`, y la solucion es la misma — colgar la pantalla del grupo del rol—.
 *
 * Sin pedir nada desde el servidor, igual que la agenda, la caja y el gestor de
 * contenidos: la bandeja depende del rol de la sesion y el componente la pide con
 * las cookies del navegador.
 */
export default function PaginaReprogramaciones() {
  return (
    <section>
      <h1 className="text-xl font-semibold text-foreground">
        Solicitudes de cambio de fecha
      </h1>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
        Tramites abiertos por los pacientes desde su portal. Acuerde la nueva
        hora con el odontologo antes de aprobar: al aprobar, la cita actual queda
        cancelada y se crea otra en la franja elegida, conservando el adelanto ya
        pagado.
      </p>

      <div className="mt-6">
        <BandejaDeReprogramaciones />
      </div>
    </section>
  );
}
