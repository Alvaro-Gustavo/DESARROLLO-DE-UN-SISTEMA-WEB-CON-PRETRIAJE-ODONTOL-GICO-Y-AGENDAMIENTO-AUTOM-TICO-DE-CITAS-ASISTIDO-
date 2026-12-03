/**
 * Validacion local del alta de cuenta y de la contrasena asignada.
 *
 * Replica la politica de `PasswordPlana` del backend (NIST SP 800-63B: longitud
 * por encima de composicion) solo para avisar ANTES de enviar. El backend la
 * vuelve a aplicar: esta copia es ergonomia, no seguridad.
 */

export const LONGITUD_MINIMA_PASSWORD = 12;
export const LONGITUD_MAXIMA_PASSWORD = 128;

/** Mismo patron que el value object `Email` del backend. */
const PATRON_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Devuelve el problema de la contrasena, o `undefined` si es aceptable. */
export function errorDePassword(password: string): string | undefined {
  if (password.trim().length === 0) {
    return 'Escriba una contrasena.';
  }
  if (password.length < LONGITUD_MINIMA_PASSWORD) {
    return `Debe tener al menos ${LONGITUD_MINIMA_PASSWORD} caracteres. Una frase larga es mas segura y mas facil de recordar que una palabra con simbolos.`;
  }
  if (password.length > LONGITUD_MAXIMA_PASSWORD) {
    return `No puede superar ${LONGITUD_MAXIMA_PASSWORD} caracteres.`;
  }
  return undefined;
}

/** Devuelve el problema del correo, o `undefined` si es aceptable. */
export function errorDeEmail(email: string): string | undefined {
  const limpio = email.trim();
  if (limpio.length === 0) {
    return 'Escriba el correo de la cuenta.';
  }
  if (limpio.length > 254 || !PATRON_EMAIL.test(limpio)) {
    return 'El formato del correo no es valido.';
  }
  return undefined;
}
