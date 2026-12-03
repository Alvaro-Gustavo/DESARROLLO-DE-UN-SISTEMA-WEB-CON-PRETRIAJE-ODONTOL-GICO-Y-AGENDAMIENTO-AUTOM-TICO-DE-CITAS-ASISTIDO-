/**
 * Proteccion CSRF por double submit cookie, lado cliente.
 *
 * COMO FUNCIONA, y por que el cliente tiene que participar. El JWT viaja en una
 * cookie `HttpOnly` y el navegador la adjunta sola, incluso en una peticion
 * originada por un sitio atacante. Lo que el atacante NO puede hacer es LEER una
 * cookie de otro origen, asi que el backend emite un token aleatorio en una
 * cookie legible y exige que se repita en una cabecera. Repetirlo demuestra que
 * quien construyo la peticion podia leer la cookie.
 *
 * Por eso `csrf_token` es la unica cookie del sistema con `httpOnly: false`, y
 * es deliberado, no un descuido: si fuera HttpOnly este mecanismo no existiria.
 */

export const COOKIE_CSRF = 'csrf_token';
export const CABECERA_CSRF = 'x-csrf-token';

/** Endpoint que emite la cookie. Mismo path que el backend, via proxy 1:1. */
const RUTA_CSRF = '/auth/csrf';

/**
 * Metodos que el backend considera mutantes.
 *
 * GET, HEAD y OPTIONS quedan fuera porque no cambian estado, y `CsrfGuard` los
 * exime por su cuenta. Mandar la cabecera en ellos no romperia nada, pero
 * sugeriria una proteccion que ahi no aplica.
 */
const METODOS_MUTANTES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function esMetodoMutante(metodo: string): boolean {
  return METODOS_MUTANTES.has(metodo.toUpperCase());
}

/**
 * Lee la cookie CSRF del navegador.
 *
 * Devuelve null en el servidor: `document` no existe durante el render de un
 * Server Component, y este cliente esta pensado para ejecutarse en el navegador.
 */
export function leerTokenCsrf(): string | null {
  if (typeof document === 'undefined') {
    return null;
  }

  const par = document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${COOKIE_CSRF}=`));

  if (par === undefined) {
    return null;
  }

  const valor = decodeURIComponent(par.slice(COOKIE_CSRF.length + 1));
  return valor.length > 0 ? valor : null;
}

/**
 * Promesa en vuelo de `POST /auth/csrf`, compartida.
 *
 * Sin esto, abrir una pantalla que dispara tres mutaciones a la vez pediria tres
 * tokens en paralelo; cada respuesta sobrescribe la cookie anterior, asi que dos
 * de las tres peticiones saldrian con un token que ya no es el vigente y el
 * backend las rechazaria. Es la misma clase de carrera que se resuelve en el
 * refresh de sesion.
 */
let solicitudEnVuelo: Promise<string | null> | null = null;

/**
 * Devuelve el token CSRF, pidiendolo al backend si aun no hay cookie.
 *
 * No lanza si no consigue token: deja que la peticion salga sin cabecera y sea
 * el backend quien la rechace con su propio 403. Fallar aqui produciria un error
 * de cliente que oculta la respuesta real del servidor.
 */
export async function obtenerTokenCsrf(): Promise<string | null> {
  const existente = leerTokenCsrf();
  if (existente !== null) {
    return existente;
  }

  solicitudEnVuelo ??= (async () => {
    try {
      await fetch(RUTA_CSRF, { method: 'POST', credentials: 'include' });
      return leerTokenCsrf();
    } catch {
      return null;
    } finally {
      solicitudEnVuelo = null;
    }
  })();

  return solicitudEnVuelo;
}
