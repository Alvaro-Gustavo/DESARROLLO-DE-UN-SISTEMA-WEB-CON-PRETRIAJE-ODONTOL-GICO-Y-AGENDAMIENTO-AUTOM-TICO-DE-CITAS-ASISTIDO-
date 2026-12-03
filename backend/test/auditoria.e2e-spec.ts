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
import { ListarRecepcionistasUseCase } from '../src/modules/recepcionistas/application/use-cases/listar-recepcionistas.use-case';

/**
 * Pruebas E2E de la escritura en `auditoria_logs`.
 *
 * POR QUE ESTA SUITE EXISTE APARTE
 *
 * Las demas suites ejercen la auditoria de refilon: sus 403 y sus logins
 * fallidos escriben filas, pero ninguna las mira. Aqui se comprueba lo que
 * ninguna otra puede:
 *
 *   - Que un 5xx acaba en la tabla. No se puede provocar un 500 por HTTP con
 *     entrada adversaria —se intentaron cuatro vias y la API devolvio 400, 404
 *     o 200 en todas, que es una buena noticia sobre el backend—, asi que se
 *     fuerza sustituyendo un caso de uso por uno que lanza. Es la unica forma
 *     honesta de cubrir esa rama: la alternativa seria insertar una fila a mano
 *     y afirmar que la escribio el filtro.
 *   - Que el `traceId` que recibe el cliente es EXACTAMENTE el de la fila. Ese
 *     cruce es la razon de ser de `idx_auditoria_trace_id`, que estuvo
 *     construido desde el init para una consulta que nunca se podia hacer.
 *   - Que la inmutabilidad es una regla fisica y no un COMMENT.
 *
 * Las filas que deja no se borran aqui: no se puede, y de eso se trata. Las
 * retira el `globalTeardown` de `purgar-auditoria.ts`.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.aud.admin@duodent.test';
const EMAIL_RECEP = 'e2e.aud.recep@duodent.test';
const EMAILS = [EMAIL_ADMIN, EMAIL_RECEP];

const COOKIE_SESION = 'duodent_session';
const COOKIE_CSRF = 'csrf_token';

/** Fallo simulado en la capa de aplicacion: el filtro lo vera como 5xx. */
const MENSAJE_FALLO = 'fallo simulado de infraestructura';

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

describe('Auditoria (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;

  const ids: Record<string, string> = {};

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
      /*
        El unico modo determinista de obtener un 500. Un Error pelado —ni
        HttpException, ni DomainError— es justo lo que el filtro clasifica como
        "desconocido: errores de Prisma, bugs, fallos de red".
      */
      .overrideProvider(ListarRecepcionistasUseCase)
      .useValue({
        ejecutar: () => {
          throw new Error(MENSAJE_FALLO);
        },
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

    const passwordHash = await argon2.hash(PASSWORD, PARAMETROS_ARGON2ID);
    const cuentas: Array<[string, RolUsuario]> = [
      [EMAIL_ADMIN, RolUsuario.SUPERADMIN],
      [EMAIL_RECEP, RolUsuario.RECEPCIONISTA],
    ];

    for (const [email, rol] of cuentas) {
      const usuario = await prisma.usuario.create({
        data: { email, passwordHash, rol },
      });
      ids[email] = usuario.id;
    }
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

  /**
   * Limpia usuarios, NO `auditoria_logs`: el trigger lo impide y es el
   * comportamiento que esta suite verifica. Lo hace el globalTeardown.
   */
  async function limpiar(): Promise<void> {
    const usuarios = await prisma.usuario.findMany({
      where: { email: { in: EMAILS } },
      select: { id: true },
    });
    const idsUsuarios = usuarios.map((u) => u.id);

    await prisma.refreshToken.deleteMany({
      where: { usuarioId: { in: idsUsuarios } },
    });
    await prisma.sesion.deleteMany({
      where: { usuarioId: { in: idsUsuarios } },
    });
    await prisma.codigoRecuperacion.deleteMany({
      where: { usuarioId: { in: idsUsuarios } },
    });
    await prisma.usuario.deleteMany({ where: { id: { in: idsUsuarios } } });
  }

  async function sesionDe(
    email: string,
  ): Promise<{ cookieSesion: string; csrf: string }> {
    const csrfRes = await request(app.getHttpServer()).post('/auth/csrf');
    const csrf = leerCookie(cabecerasDe(csrfRes), COOKIE_CSRF) as string;

    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .set('Cookie', `${COOKIE_CSRF}=${csrf}`)
      .set('x-csrf-token', csrf)
      .send({ email, password: PASSWORD })
      .expect(200);

    return {
      cookieSesion: leerCookie(cabecerasDe(login), COOKIE_SESION) as string,
      csrf,
    };
  }

  describe('1. Errores de servidor (5xx)', () => {
    it('persiste el 500 con el MISMO traceId que recibe el cliente', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      const respuesta = await request(app.getHttpServer())
        .get('/recepcionistas')
        .set('Cookie', `${COOKIE_SESION}=${admin.cookieSesion}`)
        .expect(500);

      const traceId = (respuesta.body as { traceId: string }).traceId;
      expect(traceId).toEqual(expect.any(String));

      const fila = await esperarFila(traceId);

      expect(fila).not.toBeNull();
      expect(fila?.accion).toBe('ERROR_SERVIDOR');
      expect(fila?.usuarioId).toBe(ids[EMAIL_ADMIN]);
      expect(fila?.recursoAfectado).toBe('GET /recepcionistas');
      expect(fila?.metadata).toEqual({ status: 500, tipo: 'Error' });
    });

    it('no filtra el mensaje interno del error ni al cliente ni a la tabla', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      const respuesta = await request(app.getHttpServer())
        .get('/recepcionistas')
        .set('Cookie', `${COOKIE_SESION}=${admin.cookieSesion}`)
        .expect(500);

      // ASVS V7.4.1: el cliente ve que fallo, no por que.
      expect(respuesta.body).toMatchObject({
        message: 'Error interno del servidor',
      });
      expect(JSON.stringify(respuesta.body)).not.toContain(MENSAJE_FALLO);

      const traceId = (respuesta.body as { traceId: string }).traceId;
      const fila = await esperarFila(traceId);

      // En la fila va la CLASE del error, nunca su mensaje: puede arrastrar
      // datos del dominio y la fila no se podra borrar despues.
      expect(JSON.stringify(fila?.metadata)).not.toContain(MENSAJE_FALLO);
    });
  });

  describe('2. Acceso denegado (403)', () => {
    it('persiste la violacion de rol con el usuario que la intento', async () => {
      const recep = await sesionDe(EMAIL_RECEP);

      // DELETE /recepcionistas/:id esta reservado a SUPERADMIN.
      const respuesta = await request(app.getHttpServer())
        .delete(`/recepcionistas/${ids[EMAIL_RECEP]}`)
        .set('Cookie', [
          `${COOKIE_SESION}=${recep.cookieSesion}`,
          `${COOKIE_CSRF}=${recep.csrf}`,
        ])
        .set('x-csrf-token', recep.csrf)
        .expect(403);

      const traceId = (respuesta.body as { traceId: string }).traceId;
      const fila = await esperarFila(traceId);

      expect(fila?.accion).toBe('ACCESO_DENEGADO');
      expect(fila?.usuarioId).toBe(ids[EMAIL_RECEP]);
    });
  });

  describe('3. Autenticacion fallida', () => {
    it('persiste la contrasena erronea sin usuario y sin la contrasena', async () => {
      const csrfRes = await request(app.getHttpServer()).post('/auth/csrf');
      const csrf = leerCookie(cabecerasDe(csrfRes), COOKIE_CSRF) as string;

      const respuesta = await request(app.getHttpServer())
        .post('/auth/login')
        .set('Cookie', `${COOKIE_CSRF}=${csrf}`)
        .set('x-csrf-token', csrf)
        .send({ email: EMAIL_ADMIN, password: 'Password-Incorrecta-2026' })
        .expect(401);

      const traceId = (respuesta.body as { traceId: string }).traceId;
      const fila = await esperarFila(traceId);

      expect(fila?.accion).toBe('AUTENTICACION_FALLIDA');
      // Todavia no hay identidad resuelta, aunque el email exista.
      expect(fila?.usuarioId).toBeNull();
      // El COMMENT de la tabla prohibe credenciales, ni siquiera parcialmente.
      expect(JSON.stringify(fila)).not.toContain('Password-Incorrecta-2026');
    });
  });

  describe('4. Lo que NO se audita', () => {
    it('un 404 no deja fila: es error del cliente y la tabla no se puede limpiar', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);
      const antes = await prisma.auditoriaLog.count();

      const respuesta = await request(app.getHttpServer())
        .get('/recepcionistas/3f2a4b1c-5d6e-4f70-8a91-b2c3d4e5f607')
        .set('Cookie', `${COOKIE_SESION}=${admin.cookieSesion}`)
        .expect(404);

      const traceId = (respuesta.body as { traceId: string }).traceId;
      await new Promise((seguir) => setTimeout(seguir, 300));

      expect(
        await prisma.auditoriaLog.count({ where: { traceId } }),
      ).toBe(0);
      expect(await prisma.auditoriaLog.count()).toBe(antes);
    });
  });

  describe('5. Inmutabilidad impuesta por la base (SQLSTATE 23001)', () => {
    it('rechaza UPDATE, DELETE y TRUNCATE sobre una fila real', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);
      const respuesta = await request(app.getHttpServer())
        .get('/recepcionistas')
        .set('Cookie', `${COOKIE_SESION}=${admin.cookieSesion}`)
        .expect(500);

      const traceId = (respuesta.body as { traceId: string }).traceId;
      await esperarFila(traceId);

      await esperarCodigo23001(
        `UPDATE "auditoria_logs" SET accion='ALTERADO' WHERE trace_id='${traceId}'`,
      );
      await esperarCodigo23001(
        `DELETE FROM "auditoria_logs" WHERE trace_id='${traceId}'`,
      );
      // TRUNCATE no lo intercepta el trigger de fila: necesita el de sentencia.
      await esperarCodigo23001('TRUNCATE TABLE "auditoria_logs"');

      // Y la fila sigue ahi despues de los tres intentos.
      expect(await prisma.auditoriaLog.count({ where: { traceId } })).toBe(1);
    });
  });

  /**
   * Espera a que aparezca la fila.
   *
   * La escritura es deliberadamente asincrona —`registrar` devuelve `void` para
   * que el ciclo HTTP no la espere—, asi que consultar justo tras la respuesta
   * puede llegar antes que el INSERT. Se sondea en vez de dormir un tiempo fijo:
   * una espera fija seria lenta cuando sobra y fragil cuando no basta.
   */
  async function esperarFila(
    traceId: string,
  ): Promise<{
    accion: string;
    usuarioId: string | null;
    recursoAfectado: string | null;
    metadata: unknown;
  } | null> {
    for (let intento = 0; intento < 40; intento += 1) {
      const fila = await prisma.auditoriaLog.findFirst({ where: { traceId } });
      if (fila !== null) {
        return fila;
      }
      await new Promise((seguir) => setTimeout(seguir, 50));
    }
    return null;
  }

  async function esperarCodigo23001(sql: string): Promise<void> {
    try {
      await prisma.$executeRawUnsafe(sql);
      throw new Error(`La sentencia fue ACEPTADA y deberia rechazarse: ${sql}`);
    } catch (error) {
      const codigo = (error as { meta?: { code?: string }; code?: string }).meta
        ?.code;
      if (codigo !== '23001') {
        throw error;
      }
    }
  }
});
