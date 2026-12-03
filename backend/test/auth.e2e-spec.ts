import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
// El paquete no reexporta este tipo desde su indice.
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { PrismaClient, RolUsuario } from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import { createHash } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';

import { AppModule } from '../src/app.module';
import { PARAMETROS_ARGON2ID } from '../src/modules/auth/infrastructure/services/argon2-password-hasher.adapter';

/**
 * Pruebas E2E del modulo de autenticacion.
 *
 * Ejercen el stack HTTP completo —guards, pipes, filtro de excepciones,
 * controlador, casos de uso, Prisma— contra PostgreSQL real. Lo que ninguna
 * prueba unitaria puede demostrar y estas si: que el grafo de inyeccion de
 * NestJS resuelve, y que las cookies salen con los flags correctos.
 *
 * Alcance deliberadamente NO cubierto: el rate limiting. Se neutraliza el
 * almacen del throttler (ver el overrideProvider de abajo) porque el login
 * esta limitado a 5/min por IP y esta suite hace mas de cinco peticiones a
 * /auth/login desde 127.0.0.1; con el conteo activo los tests fallarian por
 * agotamiento del limite, no por el comportamiento que quieren medir. Queda
 * como hueco conocido.
 */

const EMAIL_PRUEBA = 'e2e.auth@duodent.test';
const PASSWORD_PRUEBA = 'Passw0rd-E2E-Duodent-2026';

const COOKIE_SESION = 'duodent_session';
const COOKIE_REFRESH = 'duodent_refresh';
const COOKIE_CSRF = 'csrf_token';

/** Igual que CryptoTokenHasher: asi el test puede buscar la fila por su hash. */
const hashearToken = (token: string): string =>
  createHash('sha256').update(token, 'utf8').digest('hex');

/** Extrae el valor de una cookie concreta de las cabeceras Set-Cookie. */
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

/** Devuelve la cabecera Set-Cookie completa, para inspeccionar sus flags. */
const leerCabeceraCookie = (
  cabeceras: string[] | undefined,
  nombre: string,
): string | undefined =>
  (cabeceras ?? []).find((c) => c.startsWith(`${nombre}=`));

const cabecerasDe = (respuesta: request.Response): string[] =>
  respuesta.headers['set-cookie'] as unknown as string[];

describe('Autenticacion (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let usuarioId: string;

  beforeAll(async () => {
    const modulo: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      // Ver la nota de alcance en la cabecera del archivo.
      //
      // Se neutraliza el ALMACEN, no el guard. Motivo: el ThrottlerGuard esta
      // enganchado dos veces —a nivel de ruta con @UseGuards(ThrottlerGuard) y
      // a nivel global con { provide: APP_GUARD, useClass: ThrottlerGuard }—.
      // overrideGuard() solo alcanza el primero: los proveedores APP_GUARD no
      // se registran bajo el token APP_GUARD, sino bajo uno generado del tipo
      // "APP_GUARD (UUID: ...)", asi que ni overrideGuard ni overrideProvider
      // los tocan. Y como el guard global tambien lee el @Throttle del
      // handler, seguia aplicando el limite de 5/min del login.
      //
      // ThrottlerStorage si es un token normal de ThrottlerModule, de modo que
      // sustituirlo desactiva el conteo para AMBAS instancias del guard, que
      // por lo demas se ejecutan de verdad.
      .overrideProvider(ThrottlerStorage)
      .useValue({
        // Siempre un unico impacto: nunca alcanza el limite.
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

    // Se replica la configuracion global de main.ts. Si se omitiera, los tests
    // pasarian contra una aplicacion que no es la que se despliega.
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    );

    await app.init();

    prisma = new PrismaClient();
    await prisma.$connect();

    // Usuario de prueba. Se hashea con los MISMOS parametros que usa el
    // adaptador para que necesitaRehash() devuelva false y el re-hash
    // transparente no interfiera midiendo tiempos que no vienen al caso.
    await limpiarDatosDePrueba(prisma);
    const usuario = await prisma.usuario.create({
      data: {
        email: EMAIL_PRUEBA,
        passwordHash: await argon2.hash(PASSWORD_PRUEBA, PARAMETROS_ARGON2ID),
        rol: RolUsuario.RECEPCIONISTA,
      },
    });
    usuarioId = usuario.id;
  });

  afterAll(async () => {
    if (prisma !== undefined) {
      await limpiarDatosDePrueba(prisma);
      await prisma.$disconnect();
    }
    if (app !== undefined) {
      await app.close();
    }
  });

  /**
   * Borra el usuario de prueba y sus tokens. El orden importa: la FK de
   * refresh_tokens hacia usuarios es onDelete: Restrict, asi que borrar el
   * usuario primero fallaria.
   */
  async function limpiarDatosDePrueba(cliente: PrismaClient): Promise<void> {
    const usuario = await cliente.usuario.findUnique({
      where: { email: EMAIL_PRUEBA },
    });
    if (usuario === null) {
      return;
    }
    await cliente.refreshToken.deleteMany({ where: { usuarioId: usuario.id } });
    await cliente.sesion.deleteMany({ where: { usuarioId: usuario.id } });
    await cliente.codigoRecuperacion.deleteMany({ where: { usuarioId: usuario.id } });
    await cliente.usuario.delete({ where: { id: usuario.id } });
  }

  /** Pide un par CSRF nuevo y lo deja disponible para las peticiones mutantes. */
  async function obtenerCsrf(): Promise<string> {
    const respuesta = await request(app.getHttpServer()).post('/auth/csrf');
    return leerCookie(cabecerasDe(respuesta), COOKIE_CSRF) as string;
  }

  /** Login completo. Devuelve el cuerpo y las cookies emitidas. */
  async function iniciarSesion(): Promise<{
    accessToken: string;
    refreshToken: string;
    cabeceras: string[];
  }> {
    const csrf = await obtenerCsrf();
    const respuesta = await request(app.getHttpServer())
      .post('/auth/login')
      .set('Cookie', `${COOKIE_CSRF}=${csrf}`)
      .set('x-csrf-token', csrf)
      .send({ email: EMAIL_PRUEBA, password: PASSWORD_PRUEBA })
      .expect(200);

    const cabeceras = cabecerasDe(respuesta);
    return {
      accessToken: respuesta.body.accessToken as string,
      refreshToken: leerCookie(cabeceras, COOKIE_REFRESH) as string,
      cabeceras,
    };
  }

  // ------------------------------------------------------------------
  // 1. Proteccion CSRF
  // ------------------------------------------------------------------
  describe('1. Proteccion CSRF (/auth/csrf y CsrfGuard)', () => {
    it('emite el token en el cuerpo y en una cookie con el mismo valor', async () => {
      const respuesta = await request(app.getHttpServer())
        .post('/auth/csrf')
        .expect(200);

      const enCuerpo = respuesta.body.csrfToken as string;
      const enCookie = leerCookie(cabecerasDe(respuesta), COOKIE_CSRF);

      // 32 bytes aleatorios en hexadecimal.
      expect(enCuerpo).toMatch(/^[0-9a-f]{64}$/);
      // El doble envio exige que ambos lados coincidan.
      expect(enCookie).toBe(enCuerpo);
    });

    it('la cookie CSRF NO es HttpOnly, porque el cliente debe leerla', async () => {
      const respuesta = await request(app.getHttpServer()).post('/auth/csrf');
      const cabecera = leerCabeceraCookie(
        cabecerasDe(respuesta),
        COOKIE_CSRF,
      ) as string;

      // Ahi esta el patron: el navegador la envia sola, pero solo el mismo
      // origen puede leerla para copiarla en la cabecera.
      expect(cabecera).not.toMatch(/HttpOnly/i);
      expect(cabecera).toMatch(/SameSite=Strict/i);
    });

    it('rechaza con 403 una peticion mutante sin cabecera CSRF', async () => {
      const csrf = await obtenerCsrf();

      await request(app.getHttpServer())
        .post('/auth/login')
        .set('Cookie', `${COOKIE_CSRF}=${csrf}`)
        // Se omite deliberadamente x-csrf-token.
        .send({ email: EMAIL_PRUEBA, password: PASSWORD_PRUEBA })
        .expect(403);
    });

    it('rechaza con 403 si la cabecera no coincide con la cookie', async () => {
      const csrf = await obtenerCsrf();

      await request(app.getHttpServer())
        .post('/auth/login')
        .set('Cookie', `${COOKIE_CSRF}=${csrf}`)
        .set('x-csrf-token', 'a'.repeat(64))
        .send({ email: EMAIL_PRUEBA, password: PASSWORD_PRUEBA })
        .expect(403);
    });
  });

  // ------------------------------------------------------------------
  // 2. Validacion de entradas
  // ------------------------------------------------------------------
  describe('2. Validacion de entradas (ValidationPipe + LoginDto)', () => {
    /**
     * Todos estos casos llevan CSRF valido a proposito: los guards corren ANTES
     * que los pipes en NestJS, asi que sin CSRF la respuesta seria 403 y no se
     * estaria midiendo la validacion en absoluto.
     */
    const enviarLogin = async (cuerpo: unknown) => {
      const csrf = await obtenerCsrf();
      return request(app.getHttpServer())
        .post('/auth/login')
        .set('Cookie', `${COOKIE_CSRF}=${csrf}`)
        .set('x-csrf-token', csrf)
        .send(cuerpo as object);
    };

    it('rechaza un email con formato invalido', async () => {
      const respuesta = await enviarLogin({
        email: 'esto-no-es-un-email',
        password: PASSWORD_PRUEBA,
      });

      expect(respuesta.status).toBe(400);
      expect(String(respuesta.body.message)).toContain('email');
    });

    it('rechaza una contrasena por debajo del minimo de 12 caracteres', async () => {
      const respuesta = await enviarLogin({
        email: EMAIL_PRUEBA,
        password: 'corta123',
      });

      expect(respuesta.status).toBe(400);
      expect(String(respuesta.body.message)).toContain('12');
    });

    it('rechaza el cuerpo vacio', async () => {
      const respuesta = await enviarLogin({});
      expect(respuesta.status).toBe(400);
    });

    it('rechaza propiedades no declaradas en el DTO', async () => {
      // forbidNonWhitelisted: un campo de mas no se ignora, se rechaza. Cierra
      // el mass assignment antes de que el controlador vea el objeto.
      const respuesta = await enviarLogin({
        email: EMAIL_PRUEBA,
        password: PASSWORD_PRUEBA,
        rol: 'SUPERADMIN',
      });

      expect(respuesta.status).toBe(400);
    });

    it('la respuesta de error nunca expone stack ni detalles internos', async () => {
      const respuesta = await enviarLogin({ email: 'x', password: 'y' });

      expect(respuesta.body).toHaveProperty('traceId');
      expect(respuesta.body).not.toHaveProperty('stack');
      expect(JSON.stringify(respuesta.body)).not.toMatch(/prisma|postgres/i);
    });
  });

  // ------------------------------------------------------------------
  // 3. Login con Argon2id
  // ------------------------------------------------------------------
  describe('3. Autenticacion con Argon2id (/auth/login)', () => {
    it('acepta credenciales correctas y devuelve un accessToken en el cuerpo', async () => {
      const { accessToken } = await iniciarSesion();

      // Tres segmentos separados por punto: cabecera, payload y firma.
      expect(accessToken.split('.')).toHaveLength(3);
    });

    it('emite la cookie de sesion como HttpOnly', async () => {
      const { cabeceras } = await iniciarSesion();
      const sesion = leerCabeceraCookie(cabeceras, COOKIE_SESION) as string;

      expect(sesion).toMatch(/HttpOnly/i);
      expect(sesion).toMatch(/SameSite=Strict/i);
    });

    it('emite la cookie de refresh HttpOnly y restringida a /auth', async () => {
      const { cabeceras } = await iniciarSesion();
      const refresh = leerCabeceraCookie(cabeceras, COOKIE_REFRESH) as string;

      expect(refresh).toMatch(/HttpOnly/i);
      expect(refresh).toMatch(/SameSite=Strict/i);
      // El path estrecho es lo que impide que el token de larga vida viaje en
      // cada llamada ordinaria de la API.
      expect(refresh).toMatch(/Path=\/auth(?:;|$)/i);
    });

    it('persiste el refresh token HASHEADO, nunca en claro', async () => {
      const { refreshToken } = await iniciarSesion();

      const enClaro = await prisma.refreshToken.findFirst({
        where: { tokenHash: refreshToken },
      });
      const hasheado = await prisma.refreshToken.findUnique({
        where: { tokenHash: hashearToken(refreshToken) },
      });

      expect(enClaro).toBeNull();
      expect(hasheado).not.toBeNull();
      expect(hasheado?.revocado).toBe(false);
      expect(hasheado?.usuarioId).toBe(usuarioId);
    });

    it('rechaza con 401 una contrasena incorrecta', async () => {
      const csrf = await obtenerCsrf();

      const respuesta = await request(app.getHttpServer())
        .post('/auth/login')
        .set('Cookie', `${COOKIE_CSRF}=${csrf}`)
        .set('x-csrf-token', csrf)
        .send({ email: EMAIL_PRUEBA, password: 'PasswordIncorrecta-2026' })
        .expect(401);

      expect(respuesta.body.message).toBe('Credenciales invalidas');
    });

    it('un email inexistente devuelve el MISMO mensaje que una contrasena mala', async () => {
      const csrf = await obtenerCsrf();

      const respuesta = await request(app.getHttpServer())
        .post('/auth/login')
        .set('Cookie', `${COOKIE_CSRF}=${csrf}`)
        .set('x-csrf-token', csrf)
        .send({ email: 'nadie@duodent.test', password: PASSWORD_PRUEBA })
        .expect(401);

      // Si difirieran, se podrian enumerar los emails registrados (ASVS V3.2.3).
      expect(respuesta.body.message).toBe('Credenciales invalidas');
    });
  });

  // ------------------------------------------------------------------
  // 4. Rotacion y renovacion
  // ------------------------------------------------------------------
  describe('4. Rotacion de sesion (/auth/refresh)', () => {
    it('canjea un refresh token valido por uno nuevo y revoca el anterior', async () => {
      const { refreshToken: tokenViejo } = await iniciarSesion();
      const csrf = await obtenerCsrf();

      const respuesta = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', [
          `${COOKIE_CSRF}=${csrf}`,
          `${COOKIE_REFRESH}=${tokenViejo}`,
        ])
        .set('x-csrf-token', csrf)
        .expect(200);

      const tokenNuevo = leerCookie(
        cabecerasDe(respuesta),
        COOKIE_REFRESH,
      ) as string;

      expect(respuesta.body.accessToken.split('.')).toHaveLength(3);
      expect(tokenNuevo).not.toBe(tokenViejo);

      const filaVieja = await prisma.refreshToken.findUnique({
        where: { tokenHash: hashearToken(tokenViejo) },
      });
      const filaNueva = await prisma.refreshToken.findUnique({
        where: { tokenHash: hashearToken(tokenNuevo) },
      });

      // La rotacion: el consumido queda revocado, el nuevo nace utilizable.
      expect(filaVieja?.revocado).toBe(true);
      expect(filaNueva?.revocado).toBe(false);
    });

    it('dos renovaciones concurrentes emiten un solo sustituto y revocan la familia', async () => {
      const { refreshToken } = await iniciarSesion();
      const csrf = await obtenerCsrf();
      const original = await prisma.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashearToken(refreshToken) },
      });

      const renovar = () =>
        request(app.getHttpServer())
          .post('/auth/refresh')
          .set('Cookie', [`${COOKIE_CSRF}=${csrf}`, `${COOKIE_REFRESH}=${refreshToken}`])
          .set('x-csrf-token', csrf);
      const respuestas = await Promise.all([renovar(), renovar()]);

      expect(respuestas.map(({ status }) => status).sort()).toEqual([200, 401]);
      const familia = await prisma.refreshToken.findMany({
        where: { sesionId: original.sesionId },
      });
      expect(familia).toHaveLength(2);
      expect(familia.every(({ revocado }) => revocado)).toBe(true);
    });

    it('rechaza con 401 un refresh token inexistente', async () => {
      const csrf = await obtenerCsrf();

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', [
          `${COOKIE_CSRF}=${csrf}`,
          `${COOKIE_REFRESH}=${'0'.repeat(64)}`,
        ])
        .set('x-csrf-token', csrf)
        .expect(401);
    });

    it('rechaza con 401 cuando no llega la cookie de refresh', async () => {
      const csrf = await obtenerCsrf();

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', `${COOKIE_CSRF}=${csrf}`)
        .set('x-csrf-token', csrf)
        .expect(401);
    });

    it('reutilizar un token ya consumido revoca la familia entera', async () => {
      const { refreshToken: tokenOriginal } = await iniciarSesion();
      const csrf = await obtenerCsrf();

      // Primer canje: legitimo.
      const primera = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', [
          `${COOKIE_CSRF}=${csrf}`,
          `${COOKIE_REFRESH}=${tokenOriginal}`,
        ])
        .set('x-csrf-token', csrf)
        .expect(200);

      const tokenVigente = leerCookie(
        cabecerasDe(primera),
        COOKIE_REFRESH,
      ) as string;

      // Segundo canje con el MISMO token ya consumido: senal de robo.
      await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', [
          `${COOKIE_CSRF}=${csrf}`,
          `${COOKIE_REFRESH}=${tokenOriginal}`,
        ])
        .set('x-csrf-token', csrf)
        .expect(401);

      // El sucesor legitimo tambien cae: no se puede distinguir al ladron del
      // cliente reintentando, asi que se invalida la cadena completa.
      const filaVigente = await prisma.refreshToken.findUnique({
        where: { tokenHash: hashearToken(tokenVigente) },
      });
      expect(filaVigente?.revocado).toBe(true);

      const vivos = await prisma.refreshToken.count({
        where: { sesionId: filaVigente?.sesionId, revocado: false },
      });
      expect(vivos).toBe(0);
    });
  });

  // ------------------------------------------------------------------
  // 5. Cierre de sesion
  // ------------------------------------------------------------------
  describe('5. Cierre de sesion (/auth/logout)', () => {
    it('revoca el refresh token en la base y limpia las tres cookies', async () => {
      const { refreshToken } = await iniciarSesion();
      const csrf = await obtenerCsrf();

      const respuesta = await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Cookie', [
          `${COOKIE_CSRF}=${csrf}`,
          `${COOKIE_REFRESH}=${refreshToken}`,
        ])
        .set('x-csrf-token', csrf)
        .expect(204);

      // Lo que de verdad cierra la sesion: la fila deja de ser canjeable.
      const fila = await prisma.refreshToken.findUnique({
        where: { tokenHash: hashearToken(refreshToken) },
      });
      expect(fila?.revocado).toBe(true);

      // Y ademas el navegador olvida las tres cookies. Expires en el pasado.
      const cabeceras = cabecerasDe(respuesta);
      for (const nombre of [COOKIE_SESION, COOKIE_CSRF, COOKIE_REFRESH]) {
        const cabecera = leerCabeceraCookie(cabeceras, nombre);
        expect(cabecera).toBeDefined();
        expect(cabecera).toMatch(/Expires=Thu, 01 Jan 1970/i);
      }
    });

    it('el token revocado ya no sirve para renovar', async () => {
      const { refreshToken } = await iniciarSesion();
      const csrf = await obtenerCsrf();

      await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Cookie', [
          `${COOKIE_CSRF}=${csrf}`,
          `${COOKIE_REFRESH}=${refreshToken}`,
        ])
        .set('x-csrf-token', csrf)
        .expect(204);

      await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', [
          `${COOKIE_CSRF}=${csrf}`,
          `${COOKIE_REFRESH}=${refreshToken}`,
        ])
        .set('x-csrf-token', csrf)
        .expect(401);
    });

    it('cerrar sesion dos veces no falla (idempotente)', async () => {
      const { refreshToken } = await iniciarSesion();
      const csrf = await obtenerCsrf();

      const cookies = [
        `${COOKIE_CSRF}=${csrf}`,
        `${COOKIE_REFRESH}=${refreshToken}`,
      ];

      await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Cookie', cookies)
        .set('x-csrf-token', csrf)
        .expect(204);

      // Un usuario que pulsa dos veces no debe recibir un error.
      await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Cookie', cookies)
        .set('x-csrf-token', csrf)
        .expect(204);
    });
  });
});
