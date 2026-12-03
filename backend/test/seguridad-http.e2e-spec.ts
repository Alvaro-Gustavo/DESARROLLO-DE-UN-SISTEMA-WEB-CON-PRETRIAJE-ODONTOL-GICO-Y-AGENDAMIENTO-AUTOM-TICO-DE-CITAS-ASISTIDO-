import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
// El paquete no reexporta este tipo desde su indice.
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { PrismaClient, RolUsuario } from '@prisma/client';
import * as argon2 from 'argon2';
import request from 'supertest';
import type { App } from 'supertest/types';

import { AppModule } from '../src/app.module';
import {
  RUTA_DE_LA_DOCUMENTACION,
  configurarAplicacion,
} from '../src/configuracion-de-la-aplicacion';
import { montarDocumentacion } from '../src/documentacion-de-la-api';
import { PARAMETROS_ARGON2ID } from '../src/modules/auth/infrastructure/services/argon2-password-hasher.adapter';

/**
 * Cabeceras de seguridad (ASVS V14.4) y documentacion OpenAPI.
 *
 * ESTA SUITE ARRANCA LA APLICACION DE OTRA FORMA QUE LAS DEMAS, y es el motivo
 * de que exista. Las otras 17 suites llaman a `cookieParser()` y al
 * `ValidationPipe` a mano, replicando lo que hace `main.ts`; ninguna ejecuta
 * `main.ts`. Mientras eso solo duplicaba dos lineas era deuda de mantenimiento,
 * pero con helmet se convierte en un agujero de verificacion: si las cabeceras
 * se aplicaran solo en `main.ts`, **las 1368 pruebas pasarian en verde sin que
 * una sola cabecera se hubiera emitido**, y «siguen verdes» no diria nada.
 *
 * Asi que esta suite llama a `configurarAplicacion`, que es exactamente lo que
 * llama `main.ts`. Si manana alguien quita helmet de ahi, esto se pone rojo.
 *
 * LO QUE SE COMPRUEBA, en orden de importancia:
 *
 *   1. Que las cabeceras SALEN, y que salen tambien en una respuesta de error
 *      —un 401 es la respuesta mas frecuente de una API protegida, y seria el
 *      peor sitio donde faltaran—.
 *   2. Que helmet NO rompe el trafico real: el login sigue emitiendo sus cookies
 *      y la ruta protegida sigue aceptando la sesion.
 *   3. Que la CSP relajada esta ACOTADA a `/api/docs` y no se escapa al resto.
 *   4. Que el documento OpenAPI existe y declara los dos esquemas de
 *      autenticacion que el guard acepta de verdad.
 */

const PASSWORD_PRUEBA = 'Passw0rd-E2E-Seguridad-2026';
const EMAIL = 'e2e.seguridad.recepcion@duodent.test';

const COOKIE_SESION = 'duodent_session';
const COOKIE_CSRF = 'csrf_token';

const leerCookie = (
  cabeceras: string[] | undefined,
  nombre: string,
): string | undefined => {
  const cruda = (cabeceras ?? []).find((c) => c.startsWith(`${nombre}=`));
  if (cruda === undefined) {
    return undefined;
  }
  return decodeURIComponent(cruda.split(';')[0].slice(nombre.length + 1));
};

const cabecerasDe = (respuesta: request.Response): string[] =>
  respuesta.headers['set-cookie'] as unknown as string[];

interface EsquemasDeSeguridad {
  readonly [nombre: string]: { readonly type?: string; readonly in?: string };
}

interface DocumentoOpenApi {
  readonly openapi: string;
  readonly info: { readonly title: string; readonly version: string };
  readonly paths: Readonly<Record<string, unknown>>;
  readonly components?: { readonly securitySchemes?: EsquemasDeSeguridad };
}

describe('Cabeceras de seguridad y documentacion (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;

  beforeAll(async () => {
    const modulo: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: (): Promise<ThrottlerStorageRecord> =>
          Promise.resolve({
            totalHits: 1,
            timeToExpire: 60,
            isBlocked: false,
            timeToBlockExpire: 0,
          }),
      })
      .compile();

    app = modulo.createNestApplication();

    // LA LINEA QUE JUSTIFICA LA SUITE: la misma llamada que hace main.ts.
    configurarAplicacion(app);
    montarDocumentacion(app);

    await app.init();

    prisma = new PrismaClient();
    await prisma.$connect();
    await limpiar();

    await prisma.usuario.create({
      data: {
        email: EMAIL,
        passwordHash: await argon2.hash(PASSWORD_PRUEBA, PARAMETROS_ARGON2ID),
        rol: RolUsuario.RECEPCIONISTA,
      },
    });
  });

  afterAll(async () => {
    if (prisma !== undefined) {
      await limpiar();
      await prisma.$disconnect();
    }
    if (app !== undefined) {
      await app.close();
    }
  });

  async function limpiar(): Promise<void> {
    const usuarios = await prisma.usuario.findMany({ where: { email: EMAIL } });
    for (const usuario of usuarios) {
      await prisma.refreshToken.deleteMany({ where: { usuarioId: usuario.id } });
      await prisma.sesion.deleteMany({ where: { usuarioId: usuario.id } });
      await prisma.codigoRecuperacion.deleteMany({ where: { usuarioId: usuario.id } });
      await prisma.usuario.delete({ where: { id: usuario.id } });
    }
  }

  // ------------------------------------------------------------------
  describe('1. Las cabeceras salen en toda respuesta', () => {
    /*
      SE COMPRUEBA SOBRE UN 401, a proposito. Una API protegida responde 401 mas
      que ninguna otra cosa, y es la respuesta que un atacante ve primero. Si las
      cabeceras solo salieran en el camino feliz, el hueco estaria justo donde mas
      se mira.
    */
    it('un 401 llega con nosniff, sin referrer y sin enmarcado', async () => {
      const respuesta = await request(app.getHttpServer())
        .get('/perfil')
        .expect(401);

      expect(respuesta.headers['x-content-type-options']).toBe('nosniff');
      expect(respuesta.headers['referrer-policy']).toBe('no-referrer');
      expect(respuesta.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(respuesta.headers['strict-transport-security']).toContain(
        'max-age=',
      );
    });

    /*
      `X-Powered-By` LO PONE EXPRESS Y HELMET LO QUITA. No es una vulnerabilidad
      por si sola: es reconocimiento gratuito para quien busca la version del
      framework con un exploit conocido.
    */
    it('no delata el framework en X-Powered-By', async () => {
      const respuesta = await request(app.getHttpServer()).get('/perfil');

      expect(respuesta.headers['x-powered-by']).toBeUndefined();
    });

    it('la politica de contenido por defecto NO admite scripts en linea', async () => {
      const respuesta = await request(app.getHttpServer()).get('/perfil');
      const csp = respuesta.headers['content-security-policy'];

      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self'");
      expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
    });
  });

  // ------------------------------------------------------------------
  describe('2. Helmet no rompe el trafico real', () => {
    /*
      ES LA COMPROBACION QUE DE VERDAD IMPORTA DE ESTE PASO. Las cabeceras pueden
      estar perfectas y haber roto la sesion: basta que algo interfiera con
      `Set-Cookie` para que la aplicacion entera deje de autenticar. Asi que se
      recorre el ciclo completo —CSRF, login, ruta protegida— con helmet puesto.
    */
    it('el login sigue emitiendo sus cookies y la sesion sigue valiendo', async () => {
      const csrfRes = await request(app.getHttpServer()).post('/auth/csrf');
      const csrf = leerCookie(cabecerasDe(csrfRes), COOKIE_CSRF) as string;

      expect(csrf).toBeDefined();

      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .set('Cookie', `${COOKIE_CSRF}=${csrf}`)
        .set('x-csrf-token', csrf)
        .send({ email: EMAIL, password: PASSWORD_PRUEBA })
        .expect(200);

      const sesion = leerCookie(cabecerasDe(login), COOKIE_SESION);
      expect(sesion).toBeDefined();

      // Y la cookie emitida bajo helmet sigue abriendo una ruta protegida.
      const perfil = await request(app.getHttpServer())
        .get('/perfil')
        .set('Cookie', `${COOKIE_SESION}=${sesion as string}`)
        .expect(200);

      /*
        SE COMPRUEBA EL ROL Y NO EL CORREO, y la ausencia del correo es la
        decision correcta, no una carencia: `/perfil` devuelve solo lo que viaja
        en el access token, y el token NO lleva PII para que interceptarlo no
        revele datos personales (ASVS V3.5). La primera version de esta prueba
        esperaba un `email` y fallo por eso — el 200 era correcto.
      */
      expect(perfil.body.rol).toBe(RolUsuario.RECEPCIONISTA);
      expect(perfil.body.email).toBeUndefined();
    });

    it('el ValidationPipe sigue rechazando un cuerpo con campos de sobra', async () => {
      const csrfRes = await request(app.getHttpServer()).post('/auth/csrf');
      const csrf = leerCookie(cabecerasDe(csrfRes), COOKIE_CSRF) as string;

      // Prueba de que `configurarAplicacion` no solo puso helmet: tambien
      // conserva lo que main.ts hacia antes.
      await request(app.getHttpServer())
        .post('/auth/login')
        .set('Cookie', `${COOKIE_CSRF}=${csrf}`)
        .set('x-csrf-token', csrf)
        .send({ email: EMAIL, password: PASSWORD_PRUEBA, rol: 'SUPERADMIN' })
        .expect(400);
    });
  });

  // ------------------------------------------------------------------
  describe('3. La CSP relajada esta acotada a la documentacion', () => {
    it('la pagina de Swagger UI se sirve y admite su script en linea', async () => {
      const respuesta = await request(app.getHttpServer())
        .get(`/${RUTA_DE_LA_DOCUMENTACION}`)
        .expect(200);

      expect(respuesta.headers['content-type']).toContain('text/html');

      const csp = respuesta.headers['content-security-policy'];
      expect(csp).toContain("script-src 'self' 'unsafe-inline'");

      /*
        SIN ESTO LA PAGINA RESPONDE 200 Y SE VE EN BLANCO. Swagger UI arranca con
        un <script> en linea; con el `script-src 'self'` por defecto el navegador
        lo bloquea y el unico rastro queda en su consola. Es el fallo que esta
        prueba existe para que no vuelva.
      */
      expect(csp).not.toContain('upgrade-insecure-requests');
    });

    /*
      LA PARTE QUE PRUEBA EL ACOTAMIENTO. Las dos llamadas a helmet escriben la
      misma cabecera y gana la ultima que corre; si el orden estuviera invertido,
      o si el montaje por ruta no filtrara, el `'unsafe-inline'` se habria
      escapado a toda la API. Aqui se comprueba el otro lado de la frontera.
    */
    it('una ruta de API NO hereda la relajacion de la documentacion', async () => {
      const api = await request(app.getHttpServer()).get('/perfil');
      const docs = await request(app.getHttpServer()).get(
        `/${RUTA_DE_LA_DOCUMENTACION}`,
      );

      expect(docs.headers['content-security-policy']).not.toBe(
        api.headers['content-security-policy'],
      );

      /*
        SE MIRA `script-src` Y NO «no haya ningun 'unsafe-inline'», que es lo que
        esta prueba comprobaba al principio y era falso: la politica por defecto
        de helmet YA trae `style-src 'self' https: 'unsafe-inline'`. Los estilos
        en linea no ejecutan codigo; los scripts si. Confundir las dos cosas
        habria dejado la prueba roja con el codigo correcto, que es la peor clase
        de falso negativo — invita a relajar el codigo para apagar la prueba.
      */
      expect(api.headers['content-security-policy']).toContain(
        "script-src 'self';",
      );
      expect(api.headers['content-security-policy']).not.toContain(
        "script-src 'self' 'unsafe-inline'",
      );
    });
  });

  // ------------------------------------------------------------------
  describe('4. El documento OpenAPI', () => {
    it('se publica, se identifica y lista rutas reales', async () => {
      const respuesta = await request(app.getHttpServer())
        .get(`/${RUTA_DE_LA_DOCUMENTACION}-json`)
        .expect(200);

      const documento = respuesta.body as DocumentoOpenApi;

      expect(documento.openapi).toMatch(/^3\./u);
      expect(documento.info.title).toBe('Duodent API');
      expect(documento.info.version).toBe('1.0');

      // Que no sea un documento vacio: tres rutas de tres modulos distintos.
      expect(Object.keys(documento.paths)).toEqual(
        expect.arrayContaining(['/auth/login', '/citas', '/servicios-portal']),
      );
    });

    /*
      LOS DOS ESQUEMAS, y la razon no es de completitud. `JwtAuthGuard` lee el
      token de la cookie HttpOnly y, si no esta, de `Authorization: Bearer`.
      Documentar solo el Bearer daria a entender que el portal se autentica asi,
      y es justo el modo que se evita para que un XSS no se lleve la credencial.
    */
    it('declara la cookie de sesion y el Bearer, que es lo que el guard acepta', () => {
      return request(app.getHttpServer())
        .get(`/${RUTA_DE_LA_DOCUMENTACION}-json`)
        .expect(200)
        .then((respuesta) => {
          const esquemas =
            (respuesta.body as DocumentoOpenApi).components?.securitySchemes ??
            {};

          /*
            EL ESQUEMA SE LLAMA `cookie`, NO `duodent_session`. `addCookieAuth`
            toma el nombre de la cookie como primer argumento pero registra el
            esquema bajo un nombre de seguridad propio, que por omision es
            «cookie»; el nombre de la cookie acaba en el campo `name` del
            esquema. Se fija aqui porque la confusion es facil y silenciosa: el
            documento sale valido y sin el esquema que se creia haber declarado.
          */
          expect(esquemas['cookie']?.in).toBe('cookie');
          expect(esquemas['bearer']?.type).toBe('http');
        });
    });
  });
});
