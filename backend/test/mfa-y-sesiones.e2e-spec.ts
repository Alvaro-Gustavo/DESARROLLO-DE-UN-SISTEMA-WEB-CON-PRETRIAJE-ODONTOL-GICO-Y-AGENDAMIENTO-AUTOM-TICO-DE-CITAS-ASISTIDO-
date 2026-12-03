import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { PrismaClient, RolUsuario } from '@prisma/client';
import * as argon2 from 'argon2';
import { createHash } from 'node:crypto';
import { authenticator } from 'otplib';
import request from 'supertest';
import type { App } from 'supertest/types';

import { AppModule } from '../src/app.module';
import { configurarAplicacion } from '../src/configuracion-de-la-aplicacion';
import { PARAMETROS_ARGON2ID } from '../src/modules/auth/infrastructure/services/argon2-password-hasher.adapter';
import {
  AUDITORIA_PORT,
  type AuditoriaPort,
} from '../src/shared/domain/ports/auditoria.port';

/*
  MFA (TOTP), CONTROL DE SESIONES Y AUDITORIA DE EXTREMO A EXTREMO.

  Aqui `otplib` NO esta mockeado: los codigos se generan con el secreto que
  devuelve `POST /auth/mfa/activar`, igual que haria la aplicacion del telefono.
  La app se monta con `configurarAplicacion`, la misma que `main.ts`, para que
  `trust proxy` este activo y la IP de `X-Forwarded-For` llegue a `sesiones`.
*/

const PASSWORD = 'Passw0rd-E2E-Mfa-2026';
const DOMINIO = '@mfa-sesiones.duodent.test';
const EMAIL_ADMIN = `admin${DOMINIO}`;
const EMAIL_ODONTO = `odonto${DOMINIO}`;
const EMAIL_RECEP = `recep${DOMINIO}`;
const EMAIL_PACIENTE = `paciente${DOMINIO}`;

const COOKIE_SESION = 'duodent_session';
const COOKIE_REFRESH = 'duodent_refresh';
const COOKIE_MFA = 'duodent_mfa';
const COOKIE_CSRF = 'csrf_token';

const leerCookie = (cabeceras: string[] | undefined, nombre: string) => {
  const cruda = (cabeceras ?? []).find((c) => c.startsWith(`${nombre}=`));
  return cruda === undefined
    ? undefined
    : decodeURIComponent(cruda.split(';')[0].slice(nombre.length + 1));
};
const cabecerasDe = (res: request.Response): string[] =>
  (res.headers['set-cookie'] ?? []) as unknown as string[];

/** Sesion a la que pertenece un refresh token, por su hash (como se guarda). */
const sesionDelToken = (prisma: PrismaClient, token: string) =>
  prisma.refreshToken
    .findUniqueOrThrow({
      where: { tokenHash: createHash('sha256').update(token, 'utf8').digest('hex') },
    })
    .then((fila) => fila.sesionId as string);

/** El codigo del PROXIMO paso de 30 s: distinto del actual, valido con window 1. */
const codigoSiguiente = (secreto: string): string =>
  authenticator.clone({ epoch: Date.now() + 30_000 }).generate(secreto);

describe('MFA TOTP y control de sesiones (E2E)', () => {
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
      .compile();

    app = modulo.createNestApplication();
    configurarAplicacion(app);
    await app.init();

    prisma = new PrismaClient();
    await prisma.$connect();
    await limpiar();

    const hash = await argon2.hash(PASSWORD, PARAMETROS_ARGON2ID);
    for (const [clave, email, rol] of [
      ['admin', EMAIL_ADMIN, RolUsuario.SUPERADMIN],
      ['odonto', EMAIL_ODONTO, RolUsuario.ODONTOLOGO],
      ['recep', EMAIL_RECEP, RolUsuario.RECEPCIONISTA],
      ['paciente', EMAIL_PACIENTE, RolUsuario.PACIENTE],
    ] as const) {
      const u = await prisma.usuario.create({
        data: { email, passwordHash: hash, rol },
      });
      ids[clave] = u.id;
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

  async function limpiar(): Promise<void> {
    const where = { usuario: { email: { endsWith: DOMINIO } } };
    await prisma.refreshToken.deleteMany({ where });
    await prisma.sesion.deleteMany({ where });
    await prisma.codigoRecuperacion.deleteMany({ where });
    await prisma.usuario.deleteMany({ where: { email: { endsWith: DOMINIO } } });
  }

  const auditoriaDe = async (accion: string, usuarioId: string) => {
    await app.get<AuditoriaPort>(AUDITORIA_PORT).vaciarPendientes();
    return prisma.auditoriaLog.findMany({
      where: { accion, usuarioId },
      orderBy: { ocurridoEn: 'desc' },
    });
  };

  async function csrf(): Promise<string> {
    const res = await request(app.getHttpServer()).post('/auth/csrf');
    return leerCookie(cabecerasDe(res), COOKIE_CSRF) as string;
  }

  /** Primer paso del login; devuelve la respuesta cruda y el csrf usado. */
  async function login(
    email: string,
    cabeceras: Record<string, string> = {},
  ): Promise<{ res: request.Response; csrf: string }> {
    const token = await csrf();
    let peticion = request(app.getHttpServer())
      .post('/auth/login')
      .set('Cookie', `${COOKIE_CSRF}=${token}`)
      .set('x-csrf-token', token);
    for (const [nombre, valor] of Object.entries(cabeceras)) {
      peticion = peticion.set(nombre, valor);
    }
    const res = await peticion.send({ email, password: PASSWORD }).expect(200);
    return { res, csrf: token };
  }

  interface Sesion {
    readonly acceso: string;
    readonly refresh: string;
    readonly csrf: string;
  }

  const sesionDe = (res: request.Response, token: string): Sesion => ({
    acceso: leerCookie(cabecerasDe(res), COOKIE_SESION) as string,
    refresh: leerCookie(cabecerasDe(res), COOKIE_REFRESH) as string,
    csrf: token,
  });

  const como = (s: Sesion) => ({
    get: (ruta: string) =>
      request(app.getHttpServer())
        .get(ruta)
        .set('Cookie', [`${COOKIE_SESION}=${s.acceso}`, `${COOKIE_CSRF}=${s.csrf}`]),
    post: (ruta: string) =>
      request(app.getHttpServer())
        .post(ruta)
        .set('Cookie', [`${COOKIE_SESION}=${s.acceso}`, `${COOKIE_CSRF}=${s.csrf}`])
        .set('x-csrf-token', s.csrf),
  });

  const verificar = (tokenMfa: string, token: string, codigo: string) =>
    request(app.getHttpServer())
      .post('/auth/mfa/verificar')
      .set('Cookie', [`${COOKIE_MFA}=${tokenMfa}`, `${COOKIE_CSRF}=${token}`])
      .set('x-csrf-token', token)
      .send({ codigo });

  const refrescar = (s: Sesion) =>
    request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Cookie', [`${COOKIE_REFRESH}=${s.refresh}`, `${COOKIE_CSRF}=${s.csrf}`])
      .set('x-csrf-token', s.csrf);

  // ------------------------------------------------------------------
  describe('1. Sesiones: IP real, navegador y auditoria del login', () => {
    it('X-Forwarded-For (trust proxy) y User-Agent llegan a la fila de la sesion', async () => {
      const { res } = await login(EMAIL_RECEP, {
        'X-Forwarded-For': '203.0.113.50',
        'User-Agent': 'NavegadorDePrueba/1.0',
      });

      expect(res.body).toHaveProperty('accessToken');
      const sesion = await prisma.sesion.findFirstOrThrow({
        where: { usuarioId: ids.recep },
        orderBy: { fechaInicio: 'desc' },
      });
      expect(sesion).toMatchObject({
        ip: '203.0.113.50',
        navegador: 'NavegadorDePrueba/1.0',
        metodo: 'PASSWORD',
        conMfa: false,
        fechaCierre: null,
      });

      const refresh = await prisma.refreshToken.findFirstOrThrow({
        where: { usuarioId: ids.recep },
        orderBy: { creadoEn: 'desc' },
      });
      expect(refresh.sesionId).toBe(sesion.id);

      const eventos = await auditoriaDe('LOGIN_EXITOSO', ids.recep);
      expect(eventos[0]).toMatchObject({ recursoAfectado: `sesiones/${sesion.id}` });
      // La IP no va a la tabla inmutable.
      expect(JSON.stringify(eventos[0].metadata)).not.toContain('203.0.113.50');
    });
  });

  // ------------------------------------------------------------------
  describe('2. Alta del MFA (TOTP real con otplib)', () => {
    let secreto: string;
    let codigos: string[];
    let sesionOdonto: Sesion;

    beforeAll(async () => {
      const { res, csrf: token } = await login(EMAIL_ODONTO);
      sesionOdonto = sesionDe(res, token);
    });

    // Desde 2026-10-12 todos los roles pueden activarlo, tambien el paciente.
    it('un PACIENTE tambien puede iniciar el alta', async () => {
      const { res, csrf: token } = await login(EMAIL_PACIENTE);
      const alta = await como(sesionDe(res, token)).post('/auth/mfa/activar').expect(200);
      expect(alta.body.otpauthUrl).toMatch(/^otpauth:\/\/totp\//);
    });

    it('activar devuelve la URI otpauth://, el QR y el secreto; en la base va CIFRADO', async () => {
      const res = await como(sesionOdonto).post('/auth/mfa/activar').expect(200);

      expect(res.body.otpauthUrl).toMatch(/^otpauth:\/\/totp\/Duodent:/);
      expect(res.body.qrDataUrl).toMatch(/^data:image\/png;base64,/);
      secreto = res.body.secreto as string;

      const fila = await prisma.usuario.findUniqueOrThrow({ where: { id: ids.odonto } });
      expect(fila.mfaActivo).toBe(false);
      expect(fila.mfaSecret).not.toBeNull();
      expect(fila.mfaSecret).not.toContain(secreto);
    });

    it('un codigo erroneo no confirma', async () => {
      await como(sesionOdonto)
        .post('/auth/mfa/confirmar')
        .send({ codigo: '000000' })
        .expect(401);
    });

    it('el codigo correcto activa y entrega 10 codigos de recuperacion', async () => {
      const res = await como(sesionOdonto)
        .post('/auth/mfa/confirmar')
        .send({ codigo: authenticator.generate(secreto) })
        .expect(200);

      codigos = res.body.codigosDeRecuperacion as string[];
      expect(codigos).toHaveLength(10);
      expect(await prisma.codigoRecuperacion.count({ where: { usuarioId: ids.odonto } })).toBe(10);

      const estado = await como(sesionOdonto).get('/auth/mfa/estado').expect(200);
      expect(estado.body).toEqual({ activo: true });
      expect(await auditoriaDe('MFA_ACTIVADO', ids.odonto)).toHaveLength(1);
    });

    it('activar otra vez con el MFA activo es 409', async () => {
      await como(sesionOdonto).post('/auth/mfa/activar').expect(409);
    });

    // ----------------------------------------------------------------
    describe('3. Login en dos pasos', () => {
      it('la contrasena correcta NO abre sesion: token intermedio en cookie /auth/mfa', async () => {
        const { res } = await login(EMAIL_ODONTO);

        expect(res.body).toEqual({ mfaRequerido: true });
        const cookies = cabecerasDe(res);
        expect(cookies.some((c) => c.startsWith(`${COOKIE_SESION}=`))).toBe(false);
        const mfa = cookies.find((c) => c.startsWith(`${COOKIE_MFA}=`)) as string;
        expect(mfa).toMatch(/HttpOnly/i);
        expect(mfa).toMatch(/Path=\/auth\/mfa/);
        expect(mfa).toMatch(/Max-Age=300/);
      });

      it('el token intermedio NO sirve como sesion', async () => {
        const { res } = await login(EMAIL_ODONTO);
        const tokenMfa = leerCookie(cabecerasDe(res), COOKIE_MFA) as string;

        await request(app.getHttpServer())
          .get('/perfil')
          .set('Cookie', `${COOKIE_SESION}=${tokenMfa}`)
          .expect(401);
      });

      it('codigo erroneo: 401 y suma un intento a la cuenta', async () => {
        const { res, csrf: token } = await login(EMAIL_ODONTO);
        const tokenMfa = leerCookie(cabecerasDe(res), COOKIE_MFA) as string;

        await verificar(tokenMfa, token, '000000').expect(401);

        const fila = await prisma.usuario.findUniqueOrThrow({ where: { id: ids.odonto } });
        expect(fila.intentosFallidos).toBe(1);
      });

      it('replay: el codigo usado al activar no sirve para entrar', async () => {
        const { res, csrf: token } = await login(EMAIL_ODONTO);
        const tokenMfa = leerCookie(cabecerasDe(res), COOKIE_MFA) as string;

        await verificar(tokenMfa, token, authenticator.generate(secreto)).expect(401);
      });

      it('codigo vigente y nuevo: entrega la sesion, marcada CON MFA', async () => {
        const { res, csrf: token } = await login(EMAIL_ODONTO);
        const tokenMfa = leerCookie(cabecerasDe(res), COOKIE_MFA) as string;

        const ok = await verificar(tokenMfa, token, codigoSiguiente(secreto)).expect(200);

        const sesion = sesionDe(ok, token);
        expect(sesion.acceso).toBeDefined();
        expect(sesion.refresh).toBeDefined();
        // La cookie intermedia se borra al canjearla.
        expect(cabecerasDe(ok).some((c) => /^duodent_mfa=;/.test(c))).toBe(true);
        await como(sesion).get('/perfil').expect(200);

        const fila = await prisma.sesion.findFirstOrThrow({
          where: { usuarioId: ids.odonto },
          orderBy: { fechaInicio: 'desc' },
        });
        expect(fila).toMatchObject({ metodo: 'PASSWORD', conMfa: true });
        const cuenta = await prisma.usuario.findUniqueOrThrow({ where: { id: ids.odonto } });
        expect(cuenta.intentosFallidos).toBe(0);
      });

      it('un codigo de recuperacion entra UNA vez y queda auditado', async () => {
        const primero = await login(EMAIL_ODONTO);
        await verificar(
          leerCookie(cabecerasDe(primero.res), COOKIE_MFA) as string,
          primero.csrf,
          codigos[0].toLowerCase(),
        ).expect(200);

        const segundo = await login(EMAIL_ODONTO);
        await verificar(
          leerCookie(cabecerasDe(segundo.res), COOKIE_MFA) as string,
          segundo.csrf,
          codigos[0],
        ).expect(401);

        expect(await auditoriaDe('MFA_CODIGO_RECUPERACION_USADO', ids.odonto)).toHaveLength(1);
      });

      it('sin cookie intermedia: 401', async () => {
        const token = await csrf();
        await request(app.getHttpServer())
          .post('/auth/mfa/verificar')
          .set('Cookie', `${COOKIE_CSRF}=${token}`)
          .set('x-csrf-token', token)
          .send({ codigo: '123456' })
          .expect(401);
      });
    });
  });

  // ------------------------------------------------------------------
  describe('4. Control de sesiones del SUPERADMIN, logout y reutilizacion', () => {
    let admin: Sesion;

    beforeAll(async () => {
      await prisma.refreshToken.updateMany({
        where: { usuarioId: ids.recep },
        data: { revocado: true },
      });
      await prisma.sesion.updateMany({
        where: { usuarioId: ids.recep, fechaCierre: null },
        data: { fechaCierre: new Date(), motivo: 'LOGOUT' },
      });
      const { res, csrf: token } = await login(EMAIL_ADMIN);
      admin = sesionDe(res, token);
    });

    it('solo el SUPERADMIN ve las sesiones: recepcion recibe 403', async () => {
      const { res, csrf: token } = await login(EMAIL_RECEP);
      await como(sesionDe(res, token)).get(`/usuarios/${ids.recep}/sesiones`).expect(403);
    });

    it('revocar UNA sesion la cierra y no expulsa de las demas', async () => {
      const a = await login(EMAIL_RECEP);
      const sesionA = sesionDe(a.res, a.csrf);
      const b = await login(EMAIL_RECEP);
      const sesionB = sesionDe(b.res, b.csrf);

      const lista = await como(admin).get(`/usuarios/${ids.recep}/sesiones`).expect(200);
      const abiertas = (lista.body as { id: string; fechaCierre: string | null }[]).filter(
        (s) => s.fechaCierre === null,
      );
      expect(abiertas.length).toBeGreaterThanOrEqual(3);

      const idA = await sesionDelToken(prisma, sesionA.refresh);

      await como(admin).post(`/usuarios/${ids.recep}/sesiones/${idA}/revocar`).expect(204);

      expect(await prisma.sesion.findUniqueOrThrow({ where: { id: idA } })).toMatchObject({
        motivo: 'REVOCADA_POR_ADMIN',
      });

      await como(sesionA).get('/notificaciones').expect(401);
      await refrescar(sesionA).expect(401);
      await como(sesionB).get('/notificaciones').expect(200);
      await refrescar(sesionB).expect(200);

      const revocadas = await auditoriaDe('SESION_REVOCADA', ids.admin);
      expect(revocadas[0]).toMatchObject({ recursoAfectado: `sesiones/${idA}` });

      // Revocar otra vez la misma: ya no hay nada que cerrar.
      await como(admin).post(`/usuarios/${ids.recep}/sesiones/${idA}/revocar`).expect(404);
    });

    it('logout cierra la sesion con motivo LOGOUT y lo audita', async () => {
      const { res, csrf: token } = await login(EMAIL_RECEP);
      const sesion = sesionDe(res, token);
      const sesionId = await sesionDelToken(prisma, sesion.refresh);

      await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Cookie', [`${COOKIE_REFRESH}=${sesion.refresh}`, `${COOKIE_CSRF}=${token}`])
        .set('x-csrf-token', token)
        .expect(204);

      expect(
        await prisma.sesion.findUniqueOrThrow({ where: { id: sesionId } }),
      ).toMatchObject({ motivo: 'LOGOUT' });
      expect((await auditoriaDe('LOGOUT', ids.recep)).length).toBeGreaterThanOrEqual(1);
    });

    it('reutilizar un refresh token cierra su familia y conserva otra sesion', async () => {
      const a = await login(EMAIL_RECEP);
      const original = sesionDe(a.res, a.csrf);
      const idA = await sesionDelToken(prisma, original.refresh);
      const b = await login(EMAIL_RECEP);
      const independiente = sesionDe(b.res, b.csrf);

      await refrescar(original).expect(200);
      await refrescar(original).expect(401);

      expect(await prisma.sesion.findUniqueOrThrow({ where: { id: idA } }))
        .toMatchObject({ motivo: 'REUTILIZACION_DE_TOKEN' });
      await como(original).get('/notificaciones').expect(401);
      await refrescar(independiente).expect(200);
    });
  });
});
