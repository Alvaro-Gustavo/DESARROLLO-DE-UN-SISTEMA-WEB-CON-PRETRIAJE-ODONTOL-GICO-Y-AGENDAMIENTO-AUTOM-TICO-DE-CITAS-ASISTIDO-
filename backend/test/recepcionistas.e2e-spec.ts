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
 * Pruebas E2E del modulo de Recepcionistas.
 *
 * Dos focos propios de este modulo, ademas del CRUD:
 *
 *   - Que un ODONTOLOGO quede FUERA, a diferencia del listado de doctores. Es
 *     la aplicacion del minimo privilegio que motivo no reutilizar esPersonal().
 *   - Que el borrado —unica operacion de este tipo en el sistema— sea real,
 *     este restringido a SUPERADMIN y NO desactive la cuenta.
 *
 * Igual que las otras suites, se neutraliza el almacen del throttler; el rate
 * limiting queda fuera de cobertura como hueco conocido.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.rec.admin@duodent.test';
const EMAIL_RECEP_A = 'e2e.rec.uno@duodent.test';
const EMAIL_RECEP_B = 'e2e.rec.dos@duodent.test';
const EMAIL_ODONTOLOGO = 'e2e.rec.odontologo@duodent.test';
const EMAIL_PACIENTE = 'e2e.rec.paciente@duodent.test';
const EMAIL_SIN_PERFIL = 'e2e.rec.sinperfil@duodent.test';
const EMAILS = [
  EMAIL_ADMIN,
  EMAIL_RECEP_A,
  EMAIL_RECEP_B,
  EMAIL_ODONTOLOGO,
  EMAIL_PACIENTE,
  EMAIL_SIN_PERFIL,
];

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

interface Sesion {
  readonly cookieSesion: string;
  readonly csrf: string;
}

describe('Recepcionistas (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;

  const ids: Record<string, string> = {};
  let perfilA: string;
  let perfilB: string;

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

    const passwordHash = await argon2.hash(PASSWORD, PARAMETROS_ARGON2ID);
    const cuentas: Array<[string, RolUsuario]> = [
      [EMAIL_ADMIN, RolUsuario.SUPERADMIN],
      [EMAIL_RECEP_A, RolUsuario.RECEPCIONISTA],
      [EMAIL_RECEP_B, RolUsuario.RECEPCIONISTA],
      [EMAIL_ODONTOLOGO, RolUsuario.ODONTOLOGO],
      [EMAIL_PACIENTE, RolUsuario.PACIENTE],
      [EMAIL_SIN_PERFIL, RolUsuario.RECEPCIONISTA],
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

  /** Orden obligatorio por la FK: recepcionistas -> usuarios es onDelete: Restrict. */
  async function limpiar(): Promise<void> {
    const usuarios = await prisma.usuario.findMany({
      where: { email: { in: EMAILS } },
    });
    const idsUsuarios = usuarios.map((u) => u.id);
    if (idsUsuarios.length === 0) {
      return;
    }
    await prisma.recepcionista.deleteMany({
      where: { usuarioId: { in: idsUsuarios } },
    });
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

  async function sesionDe(email: string): Promise<Sesion> {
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
      delete: (ruta: string) =>
        request(app.getHttpServer())
          .delete(ruta)
          .set('Cookie', cookies)
          .set('x-csrf-token', sesion.csrf),
    };
  };

  // ------------------------------------------------------------------
  describe('1. Alta de perfil (POST /recepcionistas)', () => {
    it('el superadmin da de alta un perfil y recibe 201', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      const respuesta = await como(admin)
        .post('/recepcionistas')
        .send({ usuarioId: ids[EMAIL_RECEP_A] })
        .expect(201);

      perfilA = respuesta.body.id as string;

      expect(respuesta.body.usuarioId).toBe(ids[EMAIL_RECEP_A]);
      expect(typeof respuesta.body.creadoEn).toBe('string');
    });

    it('registra un segundo perfil', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      const respuesta = await como(admin)
        .post('/recepcionistas')
        .send({ usuarioId: ids[EMAIL_RECEP_B] })
        .expect(201);

      perfilB = respuesta.body.id as string;
    });

    it('un recepcionista NO puede crear perfiles: 403', async () => {
      const recepA = await sesionDe(EMAIL_RECEP_A);

      await como(recepA)
        .post('/recepcionistas')
        .send({ usuarioId: ids[EMAIL_PACIENTE] })
        .expect(403);
    });

    it('un odontologo tampoco: 403', async () => {
      const odontologo = await sesionDe(EMAIL_ODONTOLOGO);

      await como(odontologo)
        .post('/recepcionistas')
        .send({ usuarioId: ids[EMAIL_PACIENTE] })
        .expect(403);
    });

    it('rechaza con 409 un segundo perfil para la misma cuenta', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      // UNIQUE de usuario_id, traducido de P2002 por el adaptador.
      await como(admin)
        .post('/recepcionistas')
        .send({ usuarioId: ids[EMAIL_RECEP_A] })
        .expect(409);
    });

    it('rechaza con 400 un usuarioId que no es UUID', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      await como(admin)
        .post('/recepcionistas')
        .send({ usuarioId: 'no-es-un-uuid' })
        .expect(400);
    });

    it('rechaza con 400 propiedades no declaradas en el DTO', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      // forbidNonWhitelisted cierra el mass assignment: nadie fuerza el id ni
      // la fecha de alta, que decide PostgreSQL.
      await como(admin)
        .post('/recepcionistas')
        .send({
          id: '00000000-0000-4000-8000-000000000000',
          usuarioId: ids[EMAIL_PACIENTE],
          creadoEn: '2020-01-01T00:00:00.000Z',
        })
        .expect(400);
    });

    it('exige CSRF: sin cabecera, 403', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      await request(app.getHttpServer())
        .post('/recepcionistas')
        .set('Cookie', [
          `${COOKIE_SESION}=${admin.cookieSesion}`,
          `${COOKIE_CSRF}=${admin.csrf}`,
        ])
        .send({ usuarioId: ids[EMAIL_PACIENTE] })
        .expect(403);
    });
  });

  // ------------------------------------------------------------------
  describe('2. Visibilidad: el odontologo queda fuera', () => {
    it('un odontologo NO puede listar el personal de recepcion: 403', async () => {
      const odontologo = await sesionDe(EMAIL_ODONTOLOGO);

      // Diferencia deliberada con /doctores, donde SI entra. Un odontologo
      // necesita el cuadro de doctores para derivar a un paciente; no tiene
      // motivo para enumerar al personal de recepcion (minimo privilegio).
      await como(odontologo).get('/recepcionistas').expect(403);
    });

    it('un odontologo NO puede leer un perfil concreto: 404', async () => {
      const odontologo = await sesionDe(EMAIL_ODONTOLOGO);

      // 404 y no 403: revelar que ese id corresponde a un recepcionista real
      // es justo lo que busca quien enumera identificadores (IDOR).
      await como(odontologo).get(`/recepcionistas/${perfilA}`).expect(404);
    });

    it('un paciente queda fuera de ambos', async () => {
      const paciente = await sesionDe(EMAIL_PACIENTE);

      await como(paciente).get('/recepcionistas').expect(403);
      await como(paciente).get(`/recepcionistas/${perfilA}`).expect(404);
    });

    it('para quien no tiene visibilidad, un perfil real y uno inexistente son indistinguibles', async () => {
      const odontologo = await sesionDe(EMAIL_ODONTOLOGO);
      const inexistente = '11111111-1111-4111-8111-111111111111';

      const real = await como(odontologo).get(`/recepcionistas/${perfilA}`);
      const nulo = await como(odontologo).get(`/recepcionistas/${inexistente}`);

      // Si los cuerpos difirieran, la diferencia misma seria el oraculo.
      expect(real.status).toBe(nulo.status);
      expect(real.body.message).toBe(nulo.body.message);
    });

    it('un recepcionista SI ve a sus colegas: es un directorio interno', async () => {
      const recepA = await sesionDe(EMAIL_RECEP_A);

      await como(recepA).get(`/recepcionistas/${perfilB}`).expect(200);
    });
  });

  // ------------------------------------------------------------------
  describe('3. Mi perfil (GET /recepcionistas/mi-perfil)', () => {
    it('la ruta literal NO es capturada por :id', async () => {
      const recepA = await sesionDe(EMAIL_RECEP_A);

      // Si @Get(':id') estuviera declarado antes, ParseUUIDPipe responderia 400
      // a 'mi-perfil'. Este test fija ese orden.
      const respuesta = await como(recepA)
        .get('/recepcionistas/mi-perfil')
        .expect(200);

      expect(respuesta.body.id).toBe(perfilA);
    });

    it('rol RECEPCIONISTA sin perfil dado de alta recibe 404', async () => {
      const sinPerfil = await sesionDe(EMAIL_SIN_PERFIL);

      // Es la distincion entre ROL y PERFIL: tiene el rol, no el registro. El
      // sistema responde "no hay perfil", no "no eres recepcionista".
      await como(sinPerfil).get('/recepcionistas/mi-perfil').expect(404);
    });

    it('una cuenta de odontologo recibe 404', async () => {
      const odontologo = await sesionDe(EMAIL_ODONTOLOGO);
      await como(odontologo).get('/recepcionistas/mi-perfil').expect(404);
    });

    it('sin token, 401', async () => {
      await request(app.getHttpServer())
        .get('/recepcionistas/mi-perfil')
        .expect(401);
    });
  });

  // ------------------------------------------------------------------
  describe('4. Listado paginado (GET /recepcionistas)', () => {
    it('el superadmin ve el listado con metadatos de paginacion', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      const respuesta = await como(admin)
        .get('/recepcionistas?pagina=1&tamanoPagina=10')
        .expect(200);

      expect(respuesta.body.pagina).toBe(1);
      expect(respuesta.body.tamanoPagina).toBe(10);
      expect(respuesta.body.total).toBeGreaterThanOrEqual(2);
      expect(Array.isArray(respuesta.body.items)).toBe(true);
    });

    it('un recepcionista tambien consulta el directorio', async () => {
      const recepA = await sesionDe(EMAIL_RECEP_A);
      await como(recepA).get('/recepcionistas').expect(200);
    });

    it('rechaza con 400 pagina 0: la paginacion es 1-based', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);
      await como(admin).get('/recepcionistas?pagina=0').expect(400);
    });

    it('rechaza con 400 una pagina que no es un entero', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);
      await como(admin).get('/recepcionistas?pagina=abc').expect(400);
    });

    it('rechaza con 400 un parametro de query no declarado', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);
      // Este modulo NO tiene filtro de texto: el modelo no guarda nada por lo
      // que buscar.
      await como(admin).get('/recepcionistas?texto=algo').expect(400);
    });

    it('un tamanoPagina desmedido se acota', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      const respuesta = await como(admin)
        .get('/recepcionistas?tamanoPagina=1000000')
        .expect(200);

      expect(respuesta.body.tamanoPagina).toBe(100);
    });

    it('no filtra datos de mas: solo la superficie declarada', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      const respuesta = await como(admin).get('/recepcionistas').expect(200);
      const primero = (respuesta.body.items as Array<Record<string, unknown>>)[0];

      expect(Object.keys(primero).sort()).toEqual([
        'creadoEn',
        'id',
        'usuarioId',
      ]);
    });
  });

  // ------------------------------------------------------------------
  describe('5. Revocacion del perfil (DELETE /recepcionistas/:id)', () => {
    it('un recepcionista NO puede revocarse a si mismo: 403', async () => {
      const recepB = await sesionDe(EMAIL_RECEP_B);

      await como(recepB).delete(`/recepcionistas/${perfilB}`).expect(403);

      const enBase = await prisma.recepcionista.findUnique({
        where: { id: perfilB },
      });
      expect(enBase).not.toBeNull();
    });

    it('exige CSRF tambien en el borrado', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      await request(app.getHttpServer())
        .delete(`/recepcionistas/${perfilB}`)
        .set('Cookie', [
          `${COOKIE_SESION}=${admin.cookieSesion}`,
          `${COOKIE_CSRF}=${admin.csrf}`,
        ])
        .expect(403);
    });

    it('rechaza con 400 un id que no es UUID', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);
      await como(admin).delete('/recepcionistas/no-es-un-uuid').expect(400);
    });

    it('el superadmin revoca el perfil y la fila desaparece', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      await como(admin).delete(`/recepcionistas/${perfilB}`).expect(204);

      const enBase = await prisma.recepcionista.findUnique({
        where: { id: perfilB },
      });
      expect(enBase).toBeNull();
    });

    it('revocar el perfil NO desactiva la cuenta', async () => {
      // Son cosas distintas: usuarios.rol y usuarios.activo siguen donde
      // estaban. Impedir el acceso es competencia del modulo de identidad.
      const usuario = await prisma.usuario.findUnique({
        where: { id: ids[EMAIL_RECEP_B] },
      });

      expect(usuario).not.toBeNull();
      expect(usuario?.activo).toBe(true);
      expect(usuario?.rol).toBe(RolUsuario.RECEPCIONISTA);

      // Y puede seguir autenticandose.
      await sesionDe(EMAIL_RECEP_B);
    });

    it('tras la revocacion, mi-perfil devuelve 404', async () => {
      const recepB = await sesionDe(EMAIL_RECEP_B);
      await como(recepB).get('/recepcionistas/mi-perfil').expect(404);
    });

    it('borrar dos veces devuelve 404: no es idempotente a proposito', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      // Operar sobre una vista obsoleta es sintoma de un problema del cliente,
      // y merece saberlo.
      await como(admin).delete(`/recepcionistas/${perfilB}`).expect(404);
    });

    it('la cuenta liberada admite un perfil nuevo', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      const respuesta = await como(admin)
        .post('/recepcionistas')
        .send({ usuarioId: ids[EMAIL_RECEP_B] })
        .expect(201);

      // Id distinto: es un perfil nuevo, no el resucitado.
      expect(respuesta.body.id).not.toBe(perfilB);
    });
  });
});
