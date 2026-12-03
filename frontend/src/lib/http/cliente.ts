import { CABECERA_CSRF, esMetodoMutante, obtenerTokenCsrf } from './csrf';
import { ErrorDeApi, ErrorDeRed, errorDesdeRespuesta } from './errores';

/**
 * Cliente HTTP centralizado contra el backend de Duodent.
 *
 * Todo el trafico de la aplicacion pasa por aqui. Que exista un unico punto no
 * es orden por gusto: las credenciales, el token CSRF y la renovacion de sesion
 * son decisiones que, repartidas por los componentes, acaban aplicandose en unos
 * sitios y en otros no — y el sitio donde se olvide sera el que falle en
 * produccion.
 *
 * NO LLEVA URL BASE, y es intencional. Las rutas son relativas al propio origen
 * porque `next.config.ts` reenvia los prefijos del backend con un proxy 1:1. El
 * navegador solo conoce un origen, asi que no hay peticion cross-origin que
 * autorizar y `sameSite: 'strict'` sigue siendo efectivo.
 */

const RUTA_REFRESH = '/auth/refresh';
const RUTA_LOGIN = '/auth/login';

interface OpcionesPeticion {
  readonly metodo?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Objeto que se serializa a JSON, o un `FormData` que viaja tal cual. */
  readonly cuerpo?: unknown;
  /**
   * Cabeceras propias de la operacion, p. ej. `Idempotency-Key`.
   *
   * NO PUEDEN PISAR LAS QUE GESTIONA ESTE MODULO —`Content-Type` y la del token
   * CSRF—, y el orden de mezclado lo garantiza: estas se escriben PRIMERO y las
   * gestionadas despues. Lo contrario convertiria un descuido en el punto de uso
   * en un fallo de seguridad silencioso: un llamante que pasara
   * `{ 'Content-Type': 'application/json' }` junto a un FormData mataria el
   * `boundary`, y uno que pasara la cabecera CSRF con un valor viejo haria que el
   * guard del backend rechazara la peticion sin que nadie supiera por que.
   *
   * Dicho de otro modo: esta puerta sirve para anadir cabeceras de dominio, no
   * para renegociar el transporte.
   */
  readonly cabeceras?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

/**
 * Promesa de renovacion en vuelo, compartida por todas las peticiones.
 *
 * Si cinco llamadas fallan con 401 a la vez y cada una pidiera su propio
 * refresh, los cinco competirian rotando el token contra si mismos: el backend
 * revoca el anterior al emitir uno nuevo, asi que cuatro de los cinco acabarian
 * presentando un token ya revocado y cerrarian la sesion de un usuario cuya
 * sesion era perfectamente valida. Encolarlas tras una sola promesa lo evita.
 */
let renovacionEnVuelo: Promise<boolean> | null = null;

async function renovarSesion(): Promise<boolean> {
  renovacionEnVuelo ??= (async () => {
    try {
      const token = await obtenerTokenCsrf();
      const respuesta = await fetch(RUTA_REFRESH, {
        method: 'POST',
        credentials: 'include',
        headers: token !== null ? { [CABECERA_CSRF]: token } : undefined,
      });
      return respuesta.ok;
    } catch {
      return false;
    } finally {
      renovacionEnVuelo = null;
    }
  })();

  return renovacionEnVuelo;
}

async function ejecutar(
  ruta: string,
  opciones: OpcionesPeticion,
): Promise<Response> {
  const metodo = opciones.metodo ?? 'GET';
  // Las propias primero: lo que sigue las sobrescribe si coinciden. Ver
  // `OpcionesPeticion.cabeceras`.
  const cabeceras: Record<string, string> = { ...opciones.cabeceras };

  /*
    EL `Content-Type` SE OMITE PARA `FormData`, Y ESA OMISION ES OBLIGATORIA.

    Un multipart necesita un `boundary` —el separador aleatorio entre partes— que
    el navegador genera y pone en la cabecera. Si se declara
    `Content-Type: multipart/form-data` a mano, sale SIN boundary, y el servidor
    no puede trocear el cuerpo: multer responde «Boundary not found» y la subida
    falla con un 400 que no apunta a nada.

    Declarar `application/json` sobre un FormData seria peor todavia: el cuerpo
    viajaria como multipart con la cabecera equivocada.

    Asi que la regla es: si el cuerpo es FormData, no se toca la cabecera y el
    navegador la compone.
  */
  const esFormData =
    typeof FormData !== 'undefined' && opciones.cuerpo instanceof FormData;

  if (opciones.cuerpo !== undefined && !esFormData) {
    cabeceras['Content-Type'] = 'application/json';
  }

  // La cabecera CSRF SOLO en metodos mutantes, igual que el guard del backend
  // exime a GET, HEAD y OPTIONS.
  if (esMetodoMutante(metodo)) {
    const token = await obtenerTokenCsrf();
    if (token !== null) {
      cabeceras[CABECERA_CSRF] = token;
    }
  }

  try {
    return await fetch(ruta, {
      method: metodo,
      // Sin esto el navegador no adjunta las cookies HttpOnly de sesion y TODA
      // peticion autenticada responderia 401.
      credentials: 'include',
      headers: cabeceras,
      /*
        `FormData` VIAJA TAL CUAL. `JSON.stringify` de un FormData produce '{}',
        asi que sin esta bifurcacion la subida enviaria un objeto vacio y el
        servidor responderia «adjunte la imagen» con el archivo seleccionado.
      */
      body:
        opciones.cuerpo === undefined
          ? undefined
          : esFormData
            ? (opciones.cuerpo as FormData)
            : JSON.stringify(opciones.cuerpo),
      signal: opciones.signal,
    });
  } catch (causa) {
    // Un fetch que lanza es fallo de red, no respuesta del servidor. Se
    // distingue para no mostrar "error del servidor" cuando no hubo servidor.
    throw new ErrorDeRed(causa);
  }
}

/**
 * Realiza una peticion, renovando la sesion UNA sola vez ante un 401.
 *
 * EL CONTROL CONTRA EL BUCLE INFINITO ESTA EN DOS SITIOS, y hacen falta los dos:
 *
 *   1. `yaReintentado` impide que una peticion se reintente mas de una vez. Sin
 *      el, un backend que devuelva 401 de forma persistente produciria una
 *      cadena infinita de reintentos.
 *
 *   2. Las rutas de sesion —`/auth/login` y `/auth/refresh`— quedan EXCLUIDAS
 *      del reintento. Es el control importante: si `/auth/refresh` responde 401
 *      —refresh caducado o revocado— reintentarlo llamaria otra vez a refresh
 *      para arreglar el fallo de refresh, en bucle y contra el servidor. Un 401
 *      ahi significa que la sesion termino, y la respuesta correcta es
 *      propagarlo para que la aplicacion mande al login.
 */
async function peticion<T>(
  ruta: string,
  opciones: OpcionesPeticion = {},
  yaReintentado = false,
): Promise<T> {
  const respuesta = await ejecutar(ruta, opciones);

  if (respuesta.status === 401 && !yaReintentado && esRenovable(ruta)) {
    const renovada = await renovarSesion();
    if (renovada) {
      return peticion<T>(ruta, opciones, true);
    }
  }

  if (!respuesta.ok) {
    throw await errorDesdeRespuesta(respuesta);
  }

  // 204 y otras respuestas sin cuerpo: no hay JSON que parsear.
  if (respuesta.status === 204) {
    return undefined as T;
  }

  const texto = await respuesta.text();
  return (texto.length === 0 ? undefined : JSON.parse(texto)) as T;
}

function esRenovable(ruta: string): boolean {
  return (
    !ruta.startsWith(RUTA_REFRESH) &&
    !ruta.startsWith(RUTA_LOGIN) &&
    ![
      '/auth/register',
      '/auth/verify-registration',
      '/auth/complete-profile',
    ].includes(ruta)
  );
}

export const api = {
  get: <T>(ruta: string, signal?: AbortSignal): Promise<T> =>
    peticion<T>(ruta, { metodo: 'GET', signal }),

  post: <T>(
    ruta: string,
    cuerpo?: unknown,
    cabeceras?: Readonly<Record<string, string>>,
  ): Promise<T> => peticion<T>(ruta, { metodo: 'POST', cuerpo, cabeceras }),

  /**
   * PUT, para los recursos que se REEMPLAZAN enteros en vez de parchearse.
   *
   * Hoy solo lo usa la jornada semanal, y el verbo no es cosmetico: la invariante
   * de no solapamiento de las bandas es del CONJUNTO, asi que el backend no
   * expone «anadir banda» ni «quitar banda». Un PATCH sugeriria que existe una
   * modificacion parcial que no existe.
   */
  put: <T>(ruta: string, cuerpo?: unknown): Promise<T> =>
    peticion<T>(ruta, { metodo: 'PUT', cuerpo }),

  /**
   * PATCH, con cabeceras propias opcionales.
   *
   * EL TERCER PARAMETRO EXISTE POR LA IDEMPOTENCIA. La confirmacion del adelanto
   * (`PATCH /citas/:id/confirmacion-de-pago`, RN-07) exige `Idempotency-Key`, y
   * sin esta puerta el unico modo de enviarla seria llamar a `fetch` a mano desde
   * el modulo de pagos — perdiendo de golpe las cookies de sesion, la cabecera
   * CSRF y el reintento tras renovar el token. Una pantalla de cobro saltandose
   * el cliente centralizado es exactamente lo que el comentario de cabecera de
   * este archivo advierte que acaba fallando en produccion.
   *
   * ES UN PARAMETRO OPCIONAL Y NO UN VERBO NUEVO (`patchConCabeceras`): las
   * catorce llamadas que ya existen no cambian, y un segundo verbo obligaria a
   * elegir entre dos funciones que hacen lo mismo. El contraste con `subir`, que
   * si es verbo propio, no es incoherencia: ahi lo que cambia es el tratamiento
   * del cuerpo —y con el el `Content-Type`—, no una cabecera mas.
   */
  patch: <T>(
    ruta: string,
    cuerpo?: unknown,
    cabeceras?: Readonly<Record<string, string>>,
  ): Promise<T> => peticion<T>(ruta, { metodo: 'PATCH', cuerpo, cabeceras }),

  delete: <T>(ruta: string): Promise<T> =>
    peticion<T>(ruta, { metodo: 'DELETE' }),

  /**
   * Subida de archivos como `multipart/form-data`.
   *
   * VERBO PROPIO Y NO `post` CON UN FormData, aunque internamente sea lo mismo.
   * La razon es de legibilidad en el punto de uso: `api.subir(...)` dice que esto
   * manda un archivo, mientras que `api.post(ruta, unFormData)` se lee igual que
   * un POST de JSON y oculta que el `Content-Type` se comporta distinto. Quien
   * lea el llamante no tiene por que saber esa sutileza del boundary.
   *
   * Sigue pasando por `peticion`, asi que conserva lo que importa: las cookies de
   * sesion, la cabecera CSRF y el reintento tras renovar el token.
   */
  subir: <T>(ruta: string, formulario: FormData): Promise<T> =>
    peticion<T>(ruta, { metodo: 'POST', cuerpo: formulario }),
};

export { ErrorDeApi, ErrorDeRed };
