import { api } from '@/lib/http/cliente';
import type { QrDeCobroRespuesta } from '@/types/api';

/**
 * QR de cobro de la clinica (`/configuracion/qr`).
 *
 * Sustituye a `NEXT_PUBLIC_QR_PAGO`, que quedaba incrustada en el build: cambiar
 * de cuenta bancaria exigia recompilar el frontend. Ahora lo sube recepcion y el
 * portal lo lee en cada reserva.
 */

/** Publico: el portal lo pinta en el paso de pago. `qrUrl` null si no hay. */
export const obtenerQrDeCobro = (
  signal?: AbortSignal,
): Promise<QrDeCobroRespuesta> =>
  api.get<QrDeCobroRespuesta>('/configuracion/qr', signal);

/** RECEPCIONISTA o SUPERADMIN. Campo `imagen`, como el resto de subidas. */
export const subirQrDeCobro = (archivo: File): Promise<QrDeCobroRespuesta> => {
  const formulario = new FormData();
  formulario.append('imagen', archivo);

  return api.subir<QrDeCobroRespuesta>('/configuracion/qr', formulario);
};
