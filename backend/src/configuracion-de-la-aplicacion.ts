import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import cookieParser from 'cookie-parser';
import helmet, { HelmetOptions } from 'helmet';

/**
 * Todo lo que una aplicacion de Duodent necesita antes de escuchar.
 *
 * POR QUE ESTO NO VIVE EN `main.ts`, QUE ES DONDE ESTABA. Las 17 suites E2E
 * construyen su propia aplicacion con `createNestApplication()` y **nunca
 * ejecutan `main.ts`**: cada una repetia a mano el `cookieParser()` y el
 * `ValidationPipe`. Diecisiete copias de una configuracion que se daba por
 * probada.
 *
 * Mientras lo configurado fuera solo esas dos cosas, la duplicacion era un
 * problema de mantenimiento. Con `helmet` deja de serlo: si las cabeceras de
 * seguridad se aplicaran en `main.ts`, **las 1368 pruebas pasarian en verde sin
 * haber tocado una sola cabecera**, y «las pruebas siguen verdes» no significaria
 * nada sobre si helmet rompe el trafico HTTP. Una comprobacion que no puede
 * fallar no es una comprobacion.
 *
 * Asi que la configuracion se declara una vez aqui y la llaman las dos partes.
 * `test/seguridad-http.e2e-spec.ts` arranca la aplicacion **por esta funcion** y
 * comprueba las cabeceras de verdad.
 */

/** Ruta de la documentacion OpenAPI. Sin barra inicial: la pide `SwaggerModule`. */
export const RUTA_DE_LA_DOCUMENTACION = 'api/docs';

/**
 * Politica de contenido RELAJADA, solo bajo la ruta de la documentacion.
 *
 * HACE FALTA PORQUE SWAGGER UI ES LA UNICA PAGINA HTML QUE SIRVE ESTE BACKEND, y
 * arranca con un `<script>` **en linea**. El `script-src 'self'` que helmet pone
 * por defecto lo bloquea, y el sintoma es la peor clase de fallo: la pagina
 * responde 200, se ve en blanco, y la causa solo aparece en la consola del
 * navegador.
 *
 * SE RELAJA UNA SOLA DIRECTIVA y se mantienen las demas. `useDefaults` conserva
 * el resto de la politica de helmet —incluido `object-src 'none'` y
 * `frame-ancestors 'self'`—; aqui solo se anade `'unsafe-inline'` a los scripts.
 * El `style-src` de helmet ya admite estilos en linea, asi que no se toca.
 *
 * `upgrade-insecure-requests` se desactiva EN ESTA RUTA porque en desarrollo la
 * documentacion se sirve por `http://localhost:3000`: esa directiva pide al
 * navegador que suba a `https` los recursos de la pagina, y aunque Chrome exime
 * `localhost` de la subida, no todos los navegadores lo garantizan. Con ella
 * activa, los assets de Swagger UI podrian no cargar en un navegador que la
 * aplique al pie de la letra.
 *
 * NO SE DESACTIVA LA CSP ENTERA, que era el atajo: dejar `contentSecurityPolicy:
 * false` quitaria tambien `object-src` y `frame-ancestors` de la unica pagina
 * HTML del sistema — justo donde una CSP sirve para algo.
 */
const CSP_DE_LA_DOCUMENTACION: HelmetOptions = {
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      scriptSrc: ["'self'", "'unsafe-inline'"],
      upgradeInsecureRequests: null,
    },
  },
};

/**
 * Pipe de validacion global.
 *
 * `forbidNonWhitelisted` no es paranoia: sin el, un campo no declarado en el DTO
 * se descartaria en silencio y el cliente creeria haberlo enviado. Con el, la
 * peticion se rechaza y el error dice que sobra.
 */
const pipeDeValidacion = (): ValidationPipe =>
  new ValidationPipe({
    whitelist: true, // descarta propiedades no declaradas en el DTO
    forbidNonWhitelisted: true, // y ademas rechaza la peticion si las trae
    transform: true,
    transformOptions: { enableImplicitConversion: false },
  });

/**
 * Aplica cabeceras de seguridad, lectura de cookies y validacion global.
 *
 * ORDEN DE LAS DOS LLAMADAS A HELMET: la general primero y la de la
 * documentacion despues. Es al reves de lo que parece. Las dos escriben con
 * `setHeader`, asi que **gana la ultima que corre**; si la especifica fuera
 * primero, la general le sobrescribiria la CSP y Swagger UI seguiria en blanco.
 *
 * LO QUE HELMET APORTA AQUI, por si hay que justificar cada cabecera (ASVS
 * V14.4):
 *
 *   `X-Content-Type-Options: nosniff`  es la que mas vale en este sistema, y no
 *                                      por la API: por `/uploads`. Sin ella, un
 *                                      archivo subido cuyo tipo el navegador
 *                                      «adivinara» podria ejecutarse como HTML.
 *                                      La subida ya se valida por firma; esto es
 *                                      la segunda barrera.
 *   `Content-Security-Policy`          protege la unica pagina HTML: Swagger UI.
 *   `Strict-Transport-Security`        inerte sobre http —el navegador la ignora—
 *                                      pero correcta el dia que haya TLS.
 *   `X-Frame-Options` / frame-ancestors  cierran el enmarcado en otro sitio.
 *   `Referrer-Policy: no-referrer`     evita que una URL con identificadores de
 *                                      paciente salga en la cabecera Referer.
 *
 * NO ACTIVA `Cross-Origin-Embedder-Policy`, que helmet deja apagado por defecto
 * y conviene que siga asi: exigiria CORP explicito en cada recurso incrustado y
 * romperia el servido de `/uploads` sin aportar nada a esta arquitectura.
 */
export function configurarAplicacion(app: INestApplication): void {
  /*
    TRUST PROXY: el backend nunca recibe al cliente directamente, sino al proxy
    de Next (y en produccion, antes, a Caddy). Sin esto `req.ip` es la IP del
    proxy, y con ella las sesiones registradas y el limite por IP del throttler,
    que hoy agrupa a todos los usuarios en 127.0.0.1. Con el, Express toma la IP
    de `X-Forwarded-For` saltando solo los proxies de confianza.
  */
  const confianza =
    app.get(ConfigService, { strict: false }).get<string>('TRUST_PROXY') ??
    'loopback';
  app.getHttpAdapter().getInstance().set('trust proxy', confianza);

  app.use(helmet());
  app.use(`/${RUTA_DE_LA_DOCUMENTACION}`, helmet(CSP_DE_LA_DOCUMENTACION));

  // Necesario para que el CsrfGuard pueda leer req.cookies.
  app.use(cookieParser());

  app.useGlobalPipes(pipeDeValidacion());
}
