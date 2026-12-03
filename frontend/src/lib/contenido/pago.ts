/**
 * Textos del cobro del adelanto.
 *
 * El QR de cobro YA NO VIVE AQUI: hasta el 2026-10-09 era la variable
 * `NEXT_PUBLIC_QR_PAGO`, incrustada en el build. Ahora lo sube recepcion desde
 * su panel y el portal lo lee de `GET /configuracion/qr` (`useQrDeCobro`).
 */

/** La instruccion que acompana al QR, palabra por palabra en todas partes. */
export const INSTRUCCION_DE_PAGO =
  'Escanee para pagar el 30% de adelanto. Su cita quedara asegurada cuando recepcion confirme la transferencia.';
