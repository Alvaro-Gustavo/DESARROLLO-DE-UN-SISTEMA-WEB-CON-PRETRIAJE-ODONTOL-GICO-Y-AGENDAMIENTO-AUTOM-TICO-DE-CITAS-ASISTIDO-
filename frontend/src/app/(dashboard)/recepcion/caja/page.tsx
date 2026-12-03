import type { Metadata } from 'next';

import { PanelDeCaja } from '@/components/caja/panel-de-caja';

export const metadata: Metadata = {
  title: 'Caja | Duodent',
};

/**
 * Caja de recepcion: presupuestos y ledger.
 *
 * Misma razon que en la agenda para no pedir nada desde el servidor: son datos
 * de la sesion, y el ledger ademas es financiero.
 */
export default function PaginaCaja() {
  return <PanelDeCaja />;
}
