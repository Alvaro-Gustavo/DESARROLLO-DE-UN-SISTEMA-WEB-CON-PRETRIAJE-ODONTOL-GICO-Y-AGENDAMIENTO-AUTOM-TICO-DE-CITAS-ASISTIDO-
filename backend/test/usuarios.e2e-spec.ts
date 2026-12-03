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
import {
  AUDITORIA_PORT,
  type AuditoriaPort,
} from '../src/shared/domain/ports/auditoria.port';

/**
 * Pruebas E2E de la administracion de cuentas (`/usuarios`).
 *
 * Lo que solo se puede comprobar contra PostgreSQL real, y por eso vive aqui y
 * no en las unitarias:
 *
 *   - Que cambiar rol, estado o contrasena REVOCA los refresh tokens de la
 *     cuenta (la sesion deja de renovarse).
 *   - Que nunca queda la clinica sin SUPERADMIN activo, incluso con dos
 *     administradores desactivandose el uno al otro AL MISMO TIEMPO: es lo que
 *     prueba el `SELECT ... FOR UPDATE` del repositorio.
 *   - Que la auditoria se escribe con el rol anterior y el nuevo y sin secretos.
 *   - Que el access token ya emitido sobrevive a la desactivacion hasta caducar:
 *     es el riesgo residual aceptado (ADR del TTL del JWT), y se fija aqui para
 *     que nadie lo descubra por sorpresa.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const PASSWORD_NUEVA = 'otra-frase-larga-para-e2e';
const DOMINIO = '@usuarios.e2e.duodent.test';
const EMAIL_ADMIN_A = `admin.a${DOMINIO}`;
const EMAIL_ADMIN_B = `admin.b${DOMINIO}`;
const EMAIL_RECEP = `recepcion${DOMINIO}`;
const EMAIL_ODONTOLOGO = `odontologo${DOMINIO}`;
const EMAIL_NUEVA = `nueva${DOMINIO}`;

const COOKIE_SESION = 'duodent_session';
const COOKIE_REFRESH = 'duodent_refresh';
const COOKIE_CSRF = 'csrf_token';

const leerCookie = (
  cabeceras: string[] | undefined,
  nombre: string,
): string | undefined => {
  const cruda = (cabeceras ?? []).find((c) => c.startsWith(`${nombre}=`));
  return cruda === undefined
    ? undefined
    : decodeURIComponent(cruda.split(';')[0].slice(nombre.length + 1));
};

const cabecerasDe = (respuesta: request.Response): string[] =>
  respuesta.headers['set-cookie'] as unknown as string[];

interface Sesion {
  readonly cookieSesion: string;
  readonly cookieRefresh: string;
  readonly csrf: string;
}

describe('Usuarios (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let auditoria: AuditoriaPort;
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
    auditoria = app.get<AuditoriaPort>(AUDITORIA_PORT);

    prisma = new PrismaClient();
    await prisma.$connect();
    await limpiar();
    await sembrar();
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

  async function sembrar(): Promise<void> {
    const passwordHash = await argon2.hash(PASSWORD, PARAMETROS_ARGON2ID);
    const cuentas: Array<[string, RolUsuario]> = [
      [EMAIL_ADMIN_A, RolUsuario.SUPERADMIN],
      [EMAIL_ADMIN_B, RolUsuario.SUPERADMIN],
      [EMAIL_RECEP, RolUsuario.RECEPCIONISTA],
      [EMAIL_ODONTOLOGO, RolUsuario.ODONTOLOGO],
    ];
    for (const [email, rol] of cuentas) {
      const usuario = await prisma.usuario.upsert({
        where: { email },
        create: { email, passwordHash, rol },
        update: {
          passwordHash,
          rol,
          activo: true,
          intentosFallidos: 0,
          bloqueadoHasta: null,
        },
      });
      ids[email] = usuario.id;
    }
  }

  /** Refresh tokens antes que usuarios: la FK es onDelete: Restrict. */
  async function limpiar(): Promise<void> {
    const usuarios = await prisma.usuario.findMany({
      where: { email: { endsWith: DOMINIO } },
    });
    const idsUsuarios = usuarios.map((u) => u.id);
    if (idsUsuarios.length === 0) {
      return;
    }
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

  async function sesionDe(email: string, password = PASSWORD): Promise<Sesion> {
    const csrfRes = await request(app.getHttpServer()).post('/auth/csrf');
    const csrf = leerCookie(cabecerasDe(csrfRes), COOKIE_CSRF) as string;

    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .set('Cookie', `${COOKIE_CSRF}=${csrf}`)
      .set('x-csrf-token', csrf)
      .send({ email, password })
      .expect(200);

    return {
      cookieSesion: leerCookie(cabecerasDe(login), COOKIE_SESION) as string,
      cookieRefresh: leerCookie(cabecerasDe(login), COOKIE_REFRESH) as string,
      csrf,
    };
  }

  const como = (sesion: Sesion) => {
    const cookies = [
      `${COOKIE_SESION}=${sesion.cookieSesion}`,
      `${COOKIE_CSRF}=${sesion.csrf}`,
    ];
    return {
      get: (ruta: string) =>
        request(app.getHttpServer())
          .get(ruta)
          .set('Cookie', `${COOKIE_SESION}=${sesion.cookieSesion}`),
      post: (ruta: string) =>
        request(app.getHttpServer())
          .post(ruta)
          .set('Cookie', cookies)
          .set('x-csrf-token', sesion.csrf),
      patch: (ruta: string) =>
        request(app.getHttpServer())
          .patch(ruta)
          .set('Cookie', cookies)
          .set('x-csrf-token', sesion.csrf),
    };
  };

  /** Intenta renovar la sesion con su refresh token: 200 si sigue vivo, 401 si se revoco. */
  const renovar = (sesion: Sesion) =>
    request(app.getHttpServer())
      .post('/auth/refresh')
      .set('Cookie', [
        `${COOKIE_CSRF}=${sesion.csrf}`,
        `${COOKIE_REFRESH}=${sesion.cookieRefresh}`,
      ])
      .set('x-csrf-token', sesion.csrf);

  const auditadas = async (recurso: string) => {
    await auditoria.vaciarPendientes();
    return prisma.auditoriaLog.findMany({
      where: { recursoAfectado: recurso },
      orderBy: { ocurridoEn: 'asc' },
    });
  };

  // ------------------------------------------------------------------
  describe('1. Acceso', () => {
    it.each([
      ['RECEPCIONISTA', EMAIL_RECEP],
      ['ODONTOLOGO', EMAIL_ODONTOLOGO],
    ])('un %s recibe 403 en GET /usuarios', async (_rol, email) => {
      await como(await sesionDe(email))
        .get('/usuarios')
        .expect(403);
    });

    it('sin sesion es 401', async () => {
      await request(app.getHttpServer()).get('/usuarios').expect(401);
    });

    it('un mutante sin token CSRF es 403', async () => {
      const admin = await sesionDe(EMAIL_ADMIN_A);
      await request(app.getHttpServer())
        .post('/usuarios')
        .set('Cookie', `${COOKIE_SESION}=${admin.cookieSesion}`)
        .send({ email: EMAIL_NUEVA, rol: 'PACIENTE', password: PASSWORD })
        .expect(403);
    });
  });

  // ------------------------------------------------------------------
  describe('2. Alta y lectura', () => {
    it('el SUPERADMIN crea una cuenta: 201, sin hash en la respuesta, y queda auditada', async () => {
      const admin = await sesionDe(EMAIL_ADMIN_A);

      const respuesta = await como(admin)
        .post('/usuarios')
        .send({
          email: EMAIL_NUEVA.toUpperCase(),
          rol: 'PACIENTE',
          password: PASSWORD,
        })
        .expect(201);

      ids[EMAIL_NUEVA] = respuesta.body.id as string;
      expect(respuesta.body).toEqual({
        id: expect.any(String),
        email: EMAIL_NUEVA,
        rol: 'PACIENTE',
        activo: true,
        mfaActivo: false,
        bloqueado: false,
        bloqueadoHasta: null,
      });
      expect(JSON.stringify(respuesta.body)).not.toContain('argon2');

      const [fila] = await auditadas(`usuarios/${ids[EMAIL_NUEVA]}`);
      expect(fila.accion).toBe('USUARIO_CREADO');
      expect(fila.usuarioId).toBe(ids[EMAIL_ADMIN_A]);
      expect(fila.metadata).toEqual({ rol: 'PACIENTE' });
    });

    it('la cuenta nueva puede iniciar sesion con su contrasena inicial', async () => {
      await sesionDe(EMAIL_NUEVA);
    });

    it('un correo repetido es 409 y no revela nada de la cuenta existente', async () => {
      const admin = await sesionDe(EMAIL_ADMIN_A);

      const respuesta = await como(admin)
        .post('/usuarios')
        .send({ email: EMAIL_RECEP, rol: 'PACIENTE', password: PASSWORD })
        .expect(409);

      const cuerpo = JSON.stringify(respuesta.body);
      expect(cuerpo).not.toContain(ids[EMAIL_RECEP]);
      expect(cuerpo).not.toContain(EMAIL_RECEP);
      expect(cuerpo).not.toContain('argon2');
    });

    it('una contrasena corta es 400', async () => {
      const admin = await sesionDe(EMAIL_ADMIN_A);
      await como(admin)
        .post('/usuarios')
        .send({ email: `corta${DOMINIO}`, rol: 'PACIENTE', password: 'corta' })
        .expect(400);
    });

    it('un campo de mas (activo) es 400: no se puede crear una cuenta ya desactivada o forzar campos', async () => {
      const admin = await sesionDe(EMAIL_ADMIN_A);
      await como(admin)
        .post('/usuarios')
        .send({
          email: `extra${DOMINIO}`,
          rol: 'PACIENTE',
          password: PASSWORD,
          activo: false,
        })
        .expect(400);
    });

    it('lista filtrando por rol y texto, sin passwordHash', async () => {
      const admin = await sesionDe(EMAIL_ADMIN_A);

      const respuesta = await como(admin)
        .get(`/usuarios?rol=SUPERADMIN&texto=${encodeURIComponent(DOMINIO)}`)
        .expect(200);

      const correos = (respuesta.body.items as Array<{ email: string }>).map(
        (u) => u.email,
      );
      expect(correos).toEqual([EMAIL_ADMIN_A, EMAIL_ADMIN_B]);
      expect(respuesta.body.total).toBe(2);
      expect(JSON.stringify(respuesta.body)).not.toContain('passwordHash');
    });

    it('sinPerfil=true devuelve las cuentas sin perfil vinculable', async () => {
      const admin = await sesionDe(EMAIL_ADMIN_A);

      const respuesta = await como(admin)
        .get(
          `/usuarios?sinPerfil=true&rol=PACIENTE&texto=${encodeURIComponent(DOMINIO)}`,
        )
        .expect(200);

      expect(
        (respuesta.body.items as Array<{ id: string }>).map((u) => u.id),
      ).toEqual([ids[EMAIL_NUEVA]]);
    });

    it('obtiene el detalle y responde 404 a un id inexistente', async () => {
      const admin = await sesionDe(EMAIL_ADMIN_A);
      await como(admin).get(`/usuarios/${ids[EMAIL_RECEP]}`).expect(200);
      await como(admin)
        .get('/usuarios/0b6f7c1e-2a8d-4c3e-9f1a-5d6e7f8a9b0c')
        .expect(404);
    });
  });

  // ------------------------------------------------------------------
  describe('3. Cambio de rol', () => {
    it('cambia el rol, cierra las sesiones de la cuenta y audita el rol anterior y el nuevo', async () => {
      const admin = await sesionDe(EMAIL_ADMIN_A);
      const sesionOdontologo = await sesionDe(EMAIL_ODONTOLOGO);

      const respuesta = await como(admin)
        .patch(`/usuarios/${ids[EMAIL_ODONTOLOGO]}/rol`)
        .send({ rol: 'RECEPCIONISTA' })
        .expect(200);

      expect(respuesta.body.rol).toBe('RECEPCIONISTA');
      await renovar(sesionOdontologo).expect(401);

      const [fila] = await auditadas(`usuarios/${ids[EMAIL_ODONTOLOGO]}`);
      expect(fila.accion).toBe('USUARIO_ROL_CAMBIADO');
      expect(fila.metadata).toEqual({
        rolAnterior: 'ODONTOLOGO',
        rolNuevo: 'RECEPCIONISTA',
      });
    });

    it('un SUPERADMIN no puede cambiar su propio rol: 403', async () => {
      const admin = await sesionDe(EMAIL_ADMIN_A);
      await como(admin)
        .patch(`/usuarios/${ids[EMAIL_ADMIN_A]}/rol`)
        .send({ rol: 'PACIENTE' })
        .expect(403);
    });

    it('un rol inexistente es 400', async () => {
      const admin = await sesionDe(EMAIL_ADMIN_A);
      await como(admin)
        .patch(`/usuarios/${ids[EMAIL_RECEP]}/rol`)
        .send({ rol: 'DIOS' })
        .expect(400);
    });
  });

  // ------------------------------------------------------------------
  describe('4. Contrasena asignada por administracion', () => {
    it('cambia la credencial, levanta el bloqueo y cierra las sesiones', async () => {
      const admin = await sesionDe(EMAIL_ADMIN_A);
      const sesionRecep = await sesionDe(EMAIL_RECEP);
      await prisma.usuario.update({
        where: { id: ids[EMAIL_RECEP] },
        data: {
          intentosFallidos: 5,
          bloqueadoHasta: new Date(Date.now() + 15 * 60_000),
        },
      });

      await como(admin)
        .patch(`/usuarios/${ids[EMAIL_RECEP]}/password`)
        .send({ password: PASSWORD_NUEVA })
        .expect(200);

      await renovar(sesionRecep).expect(401);
      await sesionDe(EMAIL_RECEP, PASSWORD_NUEVA);

      const filas = await auditadas(`usuarios/${ids[EMAIL_RECEP]}`);
      const restablecida = filas.find(
        (f) => f.accion === 'USUARIO_PASSWORD_RESTABLECIDA',
      );
      expect(restablecida).toBeDefined();
      const serializado = JSON.stringify(filas);
      expect(serializado).not.toContain(PASSWORD_NUEVA);
      expect(serializado).not.toContain('argon2');
    });

    it('un SUPERADMIN no puede cambiarse su propia contrasena por esta via: 403', async () => {
      const admin = await sesionDe(EMAIL_ADMIN_A);
      await como(admin)
        .patch(`/usuarios/${ids[EMAIL_ADMIN_A]}/password`)
        .send({ password: PASSWORD_NUEVA })
        .expect(403);
    });
  });

  // ------------------------------------------------------------------
  describe('5. Estado y garantia del ultimo SUPERADMIN', () => {
    it('desactivar impide el login y cierra las sesiones; reactivar lo devuelve', async () => {
      const admin = await sesionDe(EMAIL_ADMIN_A);
      const sesionNueva = await sesionDe(EMAIL_NUEVA);

      await como(admin)
        .patch(`/usuarios/${ids[EMAIL_NUEVA]}/estado`)
        .send({ activo: false })
        .expect(200);

      await renovar(sesionNueva).expect(401);
      const csrfRes = await request(app.getHttpServer()).post('/auth/csrf');
      const csrf = leerCookie(cabecerasDe(csrfRes), COOKIE_CSRF) as string;
      await request(app.getHttpServer())
        .post('/auth/login')
        .set('Cookie', `${COOKIE_CSRF}=${csrf}`)
        .set('x-csrf-token', csrf)
        .send({ email: EMAIL_NUEVA, password: PASSWORD })
        .expect(403);

      await como(admin)
        .patch(`/usuarios/${ids[EMAIL_NUEVA]}/estado`)
        .send({ activo: true })
        .expect(200);
      await sesionDe(EMAIL_NUEVA);

      const acciones = (await auditadas(`usuarios/${ids[EMAIL_NUEVA]}`)).map(
        (f) => f.accion,
      );
      expect(acciones).toEqual([
        'USUARIO_CREADO',
        'USUARIO_DESACTIVADO',
        'USUARIO_REACTIVADO',
      ]);
    });

    it('RIESGO RESIDUAL: el access token ya emitido sobrevive a la desactivacion hasta caducar', async () => {
      const adminA = await sesionDe(EMAIL_ADMIN_A);
      const adminB = await sesionDe(EMAIL_ADMIN_B);

      await como(adminB)
        .patch(`/usuarios/${ids[EMAIL_ADMIN_A]}/estado`)
        .send({ activo: false })
        .expect(200);

      // A esta desactivado y su refresh revocado, pero su access token
      // (JWT_ACCESS_TTL_SEGUNDOS) sigue firmado como SUPERADMIN: el guard no
      // consulta la base. Es la ventana aceptada en el ADR del TTL del JWT.
      await renovar(adminA).expect(401);
      await como(adminA).get('/usuarios').expect(200);

      // ...pero aun con ese token no puede dejar a la clinica sin administrador:
      // B es el unico SUPERADMIN activo.
      const respuesta = await como(adminA)
        .patch(`/usuarios/${ids[EMAIL_ADMIN_B]}/estado`)
        .send({ activo: false })
        .expect(403);
      expect(respuesta.body.message).toBe(
        'Debe quedar al menos un administrador activo',
      );

      await como(adminB)
        .patch(`/usuarios/${ids[EMAIL_ADMIN_A]}/estado`)
        .send({ activo: true })
        .expect(200);
    });

    it('degradar al ultimo SUPERADMIN activo tambien es 403', async () => {
      const adminA = await sesionDe(EMAIL_ADMIN_A);
      const adminB = await sesionDe(EMAIL_ADMIN_B);
      await como(adminB)
        .patch(`/usuarios/${ids[EMAIL_ADMIN_A]}/estado`)
        .send({ activo: false })
        .expect(200);

      await como(adminA)
        .patch(`/usuarios/${ids[EMAIL_ADMIN_B]}/rol`)
        .send({ rol: 'RECEPCIONISTA' })
        .expect(403);

      const b = await prisma.usuario.findUniqueOrThrow({
        where: { id: ids[EMAIL_ADMIN_B] },
      });
      expect(b.rol).toBe('SUPERADMIN');
      expect(b.activo).toBe(true);

      await como(adminB)
        .patch(`/usuarios/${ids[EMAIL_ADMIN_A]}/estado`)
        .send({ activo: true })
        .expect(200);
    });

    it('CARRERA: dos administradores que se desactivan a la vez nunca dejan la clinica sin ninguno', async () => {
      // Se repite para que un acierto por azar del orden de llegada no pase por
      // garantia: sin el FOR UPDATE, ambas peticiones podrian ver al otro activo.
      for (let ronda = 0; ronda < 5; ronda++) {
        const adminA = await sesionDe(EMAIL_ADMIN_A);
        const adminB = await sesionDe(EMAIL_ADMIN_B);

        const [deA, deB] = await Promise.all([
          como(adminA)
            .patch(`/usuarios/${ids[EMAIL_ADMIN_B]}/estado`)
            .send({ activo: false }),
          como(adminB)
            .patch(`/usuarios/${ids[EMAIL_ADMIN_A]}/estado`)
            .send({ activo: false }),
        ]);

        expect([deA.status, deB.status].sort()).toEqual([200, 403]);
        expect(
          await prisma.usuario.count({
            where: {
              email: { endsWith: DOMINIO },
              rol: 'SUPERADMIN',
              activo: true,
            },
          }),
        ).toBe(1);

        await prisma.usuario.updateMany({
          where: { id: { in: [ids[EMAIL_ADMIN_A], ids[EMAIL_ADMIN_B]] } },
          data: { activo: true },
        });
      }
    });
  });
});
