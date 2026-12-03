import type { CookieOptions } from 'express';

export function opcionesDeCookiesDeAuth(enProduccion: boolean): CookieOptions {
  return { secure: enProduccion, sameSite: 'strict', path: '/' };
}

/**
 * Nombres y rutas de las cookies de autenticacion.
 *
 * Viven aparte del controlador porque los consume tambien JwtAuthGuard, y un
 * guard que importa de un controlador invierte la dependencia: el guard corre
 * ANTES, y no deberia necesitar saber que existe ese controlador.
 */

/** Cookie HttpOnly con el access token. */
export const COOKIE_SESION = 'duodent_session';

/** Cookie HttpOnly con el refresh token, restringida al modulo de autenticacion. */
export const COOKIE_REFRESH = 'duodent_refresh';

/** Alcance comun de las rutas de renovacion y cierre de sesion. */
export const RUTA_COOKIE_REFRESH = '/auth';

/** Alcance de la cookie emitida antes de habilitar la revocacion en logout. */
export const RUTA_COOKIE_REFRESH_ANTERIOR = '/auth/refresh';

/**
 * Token intermedio del login con MFA (5 minutos). HttpOnly y restringida a
 * `RUTA_MFA`, igual que la de refresh: el navegador solo la envia al endpoint
 * que la canjea, y ningun script puede leerla.
 */
export const COOKIE_MFA = 'duodent_mfa';

export const RUTA_MFA = '/auth/mfa';
