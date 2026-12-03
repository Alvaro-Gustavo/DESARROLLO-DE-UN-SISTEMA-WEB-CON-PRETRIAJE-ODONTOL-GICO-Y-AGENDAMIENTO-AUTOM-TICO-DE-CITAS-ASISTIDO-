import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
// El paquete no reexporta este tipo desde su indice.
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { PrismaClient, RolUsuario } from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types';

import { AppModule } from '../src/app.module';
import { PARAMETROS_ARGON2ID } from '../src/modules/auth/infrastructure/services/argon2-password-hasher.adapter';

/**
 * Pruebas E2E de autenticacion y autorizacion en rutas protegidas.
 *
 * Complementan auth.e2e-spec.ts, que cubre el ciclo de credenciales. Estas
 * cubren lo que viene despues: que el access token emitido se VERIFIQUE, y que
 * el rol decida el acceso.
 *
 * Igual que la otra suite, se neutraliza el almacen del throttler para que el
 * limite de 5/min del login no agote la suite. El rate limiting queda fuera de
 * cobertura, como hueco conocido.
 */

const PASSWORD_PRUEBA = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_RECEPCION = 'e2e.rbac.recepcion@duodent.test';
const EMAIL_SUPERADMIN = 'e2e.rbac.superadmin@duodent.test';
const EMAILS = [EMAIL_RECEPCION, EMAIL_SUPERADMIN];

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

describe('Autorizacion en rutas protegidas (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let idRecepcion: string;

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
    await limpiar();

    const hash = await argon2.hash(PASSWORD_PRUEBA, PARAMETROS_ARGON2ID);
    const recepcion = await prisma.usuario.create({
      data: {
        email: EMAIL_RECEPCION,
        passwordHash: hash,
        rol: RolUsuario.RECEPCIONISTA,
      },
    });
    idRecepcion = recepcion.id;

    await prisma.usuario.create({
      data: {
        email: EMAIL_SUPERADMIN,
        passwordHash: hash,
        rol: RolUsuario.SUPERADMIN,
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
    const usuarios = await prisma.usuario.findMany({
      where: { email: { in: EMAILS } },
    });
    for (const usuario of usuarios) {
      await prisma.refreshToken.deleteMany({ where: { usuarioId: usuario.id } });
      await prisma.sesion.deleteMany({ where: { usuarioId: usuario.id } });
      await prisma.codigoRecuperacion.deleteMany({ where: { usuarioId: usuario.id } });
      await prisma.usuario.delete({ where: { id: usuario.id } });
    }
  }

  /** Devuelve la cookie de sesion y el access token de un usuario. */
  async function sesionDe(
    email: string,
  ): Promise<{ cookieSesion: string; accessToken: string }> {
    const csrfRes = await request(app.getHttpServer()).post('/auth/csrf');
    const csrf = leerCookie(cabecerasDe(csrfRes), COOKIE_CSRF) as string;

    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .set('Cookie', `${COOKIE_CSRF}=${csrf}`)
      .set('x-csrf-token', csrf)
      .send({ email, password: PASSWORD_PRUEBA })
      .expect(200);

    return {
      cookieSesion: leerCookie(cabecerasDe(login), COOKIE_SESION) as string,
      accessToken: login.body.accessToken as string,
    };
  }

  // ------------------------------------------------------------------
  describe('JwtAuthGuard: proteccion por defecto', () => {
    it('rechaza con 401 una ruta protegida sin token', async () => {
      // Lo que este proyecto no tenia hasta ahora: alguien que compruebe el
      // access token. Sin este guard, /perfil habria respondido 200 a cualquiera.
      await request(app.getHttpServer()).get('/perfil').expect(401);
    });

    it('rechaza con 401 un token con firma invalida', async () => {
      const { accessToken } = await sesionDe(EMAIL_RECEPCION);
      // Se altera el ultimo caracter de la firma.
      const alterado = accessToken.slice(0, -1) + (accessToken.endsWith('a') ? 'b' : 'a');

      await request(app.getHttpServer())
        .get('/perfil')
        .set('Cookie', `${COOKIE_SESION}=${alterado}`)
        .expect(401);
    });

    it('rechaza con 401 un valor que ni siquiera es un JWT', async () => {
      await request(app.getHttpServer())
        .get('/perfil')
        .set('Cookie', `${COOKIE_SESION}=esto-no-es-un-jwt`)
        .expect(401);
    });

    it('acepta el token por la cookie HttpOnly y resuelve la identidad', async () => {
      const { cookieSesion } = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await request(app.getHttpServer())
        .get('/perfil')
        .set('Cookie', `${COOKIE_SESION}=${cookieSesion}`)
        .expect(200);

      expect(respuesta.body).toEqual({
        id: idRecepcion,
        rol: 'RECEPCIONISTA',
      });
    });

    it('acepta tambien el token por cabecera Authorization: Bearer', async () => {
      const { accessToken } = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await request(app.getHttpServer())
        .get('/perfil')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(respuesta.body.id).toBe(idRecepcion);
    });

    it('el perfil NO expone PII: solo id y rol', async () => {
      const { cookieSesion } = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await request(app.getHttpServer())
        .get('/perfil')
        .set('Cookie', `${COOKIE_SESION}=${cookieSesion}`)
        .expect(200);

      // El JWT no lleva email ni nombre a proposito: interceptarlo no debe
      // revelar datos personales.
      expect(Object.keys(respuesta.body).sort()).toEqual(['id', 'rol']);
      expect(JSON.stringify(respuesta.body)).not.toContain('@');
    });

    it('los endpoints marcados @Publico siguen accesibles sin token', async () => {
      // Regresion: al registrar el guard global, /auth/csrf y /auth/login
      // habrian quedado inalcanzables sin la exencion, y nadie podria entrar.
      await request(app.getHttpServer()).post('/auth/csrf').expect(200);
    });
  });

  // ------------------------------------------------------------------
  describe('RolesGuard: autorizacion por rol', () => {
    it('deniega con 403 a un rol no autorizado', async () => {
      const { cookieSesion } = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await request(app.getHttpServer())
        .get('/perfil/solo-superadmin')
        .set('Cookie', `${COOKIE_SESION}=${cookieSesion}`)
        .expect(403);

      // 403 y no 401: se sabe quien es, simplemente no le corresponde. Un 401
      // haria que el cliente intentara renovar la sesion en bucle sin remedio.
      expect(respuesta.body.message).toBe('Acceso denegado');
    });

    it('el mensaje de 403 no enumera que roles si valdrian', async () => {
      const { cookieSesion } = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await request(app.getHttpServer())
        .get('/perfil/solo-superadmin')
        .set('Cookie', `${COOKIE_SESION}=${cookieSesion}`)
        .expect(403);

      expect(JSON.stringify(respuesta.body)).not.toContain('SUPERADMIN');
    });

    it('permite el paso al rol autorizado', async () => {
      const { cookieSesion } = await sesionDe(EMAIL_SUPERADMIN);

      const respuesta = await request(app.getHttpServer())
        .get('/perfil/solo-superadmin')
        .set('Cookie', `${COOKIE_SESION}=${cookieSesion}`)
        .expect(200);

      expect(respuesta.body).toEqual({ ok: true });
    });

    it('sin token, una ruta con @Roles devuelve 401 y no 403', async () => {
      // Confirma el ORDEN de los guards globales: JwtAuthGuard corre antes que
      // RolesGuard, asi que la falta de identidad se resuelve como 401.
      await request(app.getHttpServer())
        .get('/perfil/solo-superadmin')
        .expect(401);
    });
  });
});
