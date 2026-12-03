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
 * Pruebas E2E del modulo de Pacientes.
 *
 * El foco no es el CRUD —que tambien—, sino las dos reglas que no se ven en el
 * codigo de un endpoint: que un paciente NO pueda leer la ficha de otro, y que
 * el intento no se distinga de pedir una ficha inexistente.
 *
 * Igual que las otras suites, se neutraliza el almacen del throttler; el rate
 * limiting queda fuera de cobertura como hueco conocido.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_RECEPCION = 'e2e.pac.recepcion@duodent.test';
const EMAIL_ODONTOLOGO = 'e2e.pac.odontologo@duodent.test';
const EMAIL_PACIENTE_A = 'e2e.pac.uno@duodent.test';
const EMAIL_PACIENTE_B = 'e2e.pac.dos@duodent.test';
const EMAILS = [
  EMAIL_RECEPCION,
  EMAIL_ODONTOLOGO,
  EMAIL_PACIENTE_A,
  EMAIL_PACIENTE_B,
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
  readonly usuarioId: string;
}

describe('Pacientes (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;

  const ids: Record<string, string> = {};
  let fichaA: string;
  let fichaB: string;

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
      [EMAIL_RECEPCION, RolUsuario.RECEPCIONISTA],
      [EMAIL_ODONTOLOGO, RolUsuario.ODONTOLOGO],
      [EMAIL_PACIENTE_A, RolUsuario.PACIENTE],
      [EMAIL_PACIENTE_B, RolUsuario.PACIENTE],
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
   * Orden obligatorio por las FK: pacientes -> usuarios es onDelete: Restrict,
   * y refresh_tokens -> usuarios tambien.
   */
  async function limpiar(): Promise<void> {
    const usuarios = await prisma.usuario.findMany({
      where: { email: { in: EMAILS } },
    });
    const idsUsuarios = usuarios.map((u) => u.id);
    if (idsUsuarios.length === 0) {
      return;
    }
    await prisma.paciente.deleteMany({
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
      usuarioId: ids[email],
    };
  }

  /** Peticion autenticada, con CSRF listo para los metodos mutantes. */
  const como = (sesion: Sesion) => ({
    get: (ruta: string) =>
      request(app.getHttpServer())
        .get(ruta)
        .set('Cookie', `${COOKIE_SESION}=${sesion.cookieSesion}`),
    post: (ruta: string) =>
      request(app.getHttpServer())
        .post(ruta)
        .set('Cookie', [
          `${COOKIE_SESION}=${sesion.cookieSesion}`,
          `${COOKIE_CSRF}=${sesion.csrf}`,
        ])
        .set('x-csrf-token', sesion.csrf),
    patch: (ruta: string) =>
      request(app.getHttpServer())
        .patch(ruta)
        .set('Cookie', [
          `${COOKIE_SESION}=${sesion.cookieSesion}`,
          `${COOKIE_CSRF}=${sesion.csrf}`,
        ])
        .set('x-csrf-token', sesion.csrf),
  });

  // ------------------------------------------------------------------
  describe('1. Alta de ficha (POST /pacientes)', () => {
    it('recepcion da de alta una ficha y recibe 201 con la edad calculada', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .post('/pacientes')
        .send({
          usuarioId: ids[EMAIL_PACIENTE_A],
          nombreCompleto: '  Maria   Jose  Quispe Ch’uqi  ',
          fechaNacimiento: '1990-05-20',
          telefonoContacto: '+591 700 12345',
        })
        .expect(201);

      fichaA = respuesta.body.id as string;

      // El VO colapsa los espacios interiores y recorta los extremos.
      expect(respuesta.body.nombreCompleto).toBe('Maria Jose Quispe Ch’uqi');
      expect(respuesta.body.fechaNacimiento).toBe('1990-05-20');
      expect(respuesta.body.esMenorDeEdad).toBe(false);
      expect(typeof respuesta.body.edad).toBe('number');
    });

    it('admite telefono null: no todo paciente deja numero', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .post('/pacientes')
        .send({
          usuarioId: ids[EMAIL_PACIENTE_B],
          nombreCompleto: 'Juan Perez',
          fechaNacimiento: '2000-01-15',
          telefonoContacto: null,
        })
        .expect(201);

      fichaB = respuesta.body.id as string;
      expect(respuesta.body.telefonoContacto).toBeNull();
    });

    it('rechaza con 409 una segunda ficha para la misma cuenta', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // Lo garantiza el UNIQUE de usuario_id, traducido de P2002 a
      // PacienteYaRegistradoError por el adaptador.
      await como(recepcion)
        .post('/pacientes')
        .send({
          usuarioId: ids[EMAIL_PACIENTE_A],
          nombreCompleto: 'Duplicada',
          fechaNacimiento: '1990-05-20',
          telefonoContacto: null,
        })
        .expect(409);
    });

    it('rechaza con 403 a un odontologo: no gestiona el padron', async () => {
      const odontologo = await sesionDe(EMAIL_ODONTOLOGO);

      await como(odontologo)
        .post('/pacientes')
        .send({
          usuarioId: ids[EMAIL_PACIENTE_B],
          nombreCompleto: 'No Deberia',
          fechaNacimiento: '1990-05-20',
          telefonoContacto: null,
        })
        .expect(403);
    });

    it('rechaza con 400 una fecha de nacimiento futura', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await como(recepcion)
        .post('/pacientes')
        .send({
          usuarioId: ids[EMAIL_PACIENTE_B],
          nombreCompleto: 'Del Futuro',
          fechaNacimiento: '2090-01-01',
          telefonoContacto: null,
        })
        .expect(400);
    });

    it('rechaza con 400 una fecha que no existe en el calendario', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // Date.UTC desbordaria en silencio al 2 de marzo si el VO no lo cazara.
      await como(recepcion)
        .post('/pacientes')
        .send({
          usuarioId: ids[EMAIL_PACIENTE_B],
          nombreCompleto: 'Fecha Imposible',
          fechaNacimiento: '2001-02-30',
          telefonoContacto: null,
        })
        .expect(400);
    });

    it('rechaza con 400 un nombre con salto de linea (log injection)', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await como(recepcion)
        .post('/pacientes')
        .send({
          usuarioId: ids[EMAIL_PACIENTE_B],
          nombreCompleto: 'Ana\nadmin',
          fechaNacimiento: '1990-05-20',
          telefonoContacto: null,
        })
        .expect(400);
    });

    it('rechaza con 400 propiedades no declaradas en el DTO', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // forbidNonWhitelisted cierra el mass assignment: nadie fuerza el id.
      await como(recepcion)
        .post('/pacientes')
        .send({
          id: '00000000-0000-4000-8000-000000000000',
          usuarioId: ids[EMAIL_PACIENTE_B],
          nombreCompleto: 'Con Id Forzado',
          fechaNacimiento: '1990-05-20',
          telefonoContacto: null,
        })
        .expect(400);
    });

    it('exige CSRF tambien aqui: sin cabecera, 403', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await request(app.getHttpServer())
        .post('/pacientes')
        .set('Cookie', [
          `${COOKIE_SESION}=${recepcion.cookieSesion}`,
          `${COOKIE_CSRF}=${recepcion.csrf}`,
        ])
        .send({
          usuarioId: ids[EMAIL_PACIENTE_B],
          nombreCompleto: 'Sin Csrf',
          fechaNacimiento: '1990-05-20',
          telefonoContacto: null,
        })
        .expect(403);
    });
  });

  // ------------------------------------------------------------------
  describe('2. Aislamiento entre pacientes (IDOR)', () => {
    it('un paciente NO puede leer la ficha de otro, y recibe 404 (no 403)', async () => {
      const pacienteA = await sesionDe(EMAIL_PACIENTE_A);

      // 404 y no 403 a proposito: un 403 confirmaria que ese id corresponde a
      // una ficha real, que es justo lo que busca quien enumera identificadores
      // ajenos (ASVS V4.1.1).
      await como(pacienteA).get(`/pacientes/${fichaB}`).expect(404);
    });

    it('pedir una ficha ajena y una inexistente son indistinguibles', async () => {
      const pacienteA = await sesionDe(EMAIL_PACIENTE_A);
      const inexistente = '11111111-1111-4111-8111-111111111111';

      const ajena = await como(pacienteA).get(`/pacientes/${fichaB}`);
      const nula = await como(pacienteA).get(`/pacientes/${inexistente}`);

      // Si los cuerpos difirieran, la diferencia misma seria el oraculo.
      expect(ajena.status).toBe(nula.status);
      expect(ajena.body.message).toBe(nula.body.message);
    });

    it('un paciente SI puede leer la suya', async () => {
      const pacienteA = await sesionDe(EMAIL_PACIENTE_A);

      const respuesta = await como(pacienteA)
        .get(`/pacientes/${fichaA}`)
        .expect(200);

      expect(respuesta.body.usuarioId).toBe(ids[EMAIL_PACIENTE_A]);
    });

    it('un paciente NO puede modificar la ficha de otro', async () => {
      const pacienteA = await sesionDe(EMAIL_PACIENTE_A);

      await como(pacienteA)
        .patch(`/pacientes/${fichaB}`)
        .send({ nombreCompleto: 'Secuestrada' })
        .expect(404);

      // Y la ficha sigue intacta: el 404 no fue solo cosmetico.
      const enBase = await prisma.paciente.findUnique({
        where: { id: fichaB },
      });
      expect(enBase?.nombreCompleto).toBe('Juan Perez');
    });

    it('el padron completo esta vedado a un paciente', async () => {
      const pacienteA = await sesionDe(EMAIL_PACIENTE_A);
      await como(pacienteA).get('/pacientes').expect(403);
    });
  });

  // ------------------------------------------------------------------
  describe('3. Mi ficha (GET /pacientes/mi-ficha)', () => {
    it('la ruta literal NO es capturada por :id', async () => {
      const pacienteA = await sesionDe(EMAIL_PACIENTE_A);

      // Si @Get(':id') estuviera declarado antes, ParseUUIDPipe respondería 400
      // a 'mi-ficha'. Este test fija ese orden.
      const respuesta = await como(pacienteA)
        .get('/pacientes/mi-ficha')
        .expect(200);

      expect(respuesta.body.id).toBe(fichaA);
    });

    it('una cuenta del personal sin ficha recibe 404', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      await como(recepcion).get('/pacientes/mi-ficha').expect(404);
    });

    it('sin token, 401', async () => {
      await request(app.getHttpServer()).get('/pacientes/mi-ficha').expect(401);
    });
  });

  // ------------------------------------------------------------------
  describe('4. Listado paginado (GET /pacientes)', () => {
    it('el personal ve el padron con metadatos de paginacion', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .get('/pacientes?pagina=1&tamanoPagina=10')
        .expect(200);

      expect(respuesta.body.pagina).toBe(1);
      expect(respuesta.body.tamanoPagina).toBe(10);
      expect(Array.isArray(respuesta.body.items)).toBe(true);
      expect(respuesta.body.total).toBeGreaterThanOrEqual(2);
    });

    it('filtra por texto sin distinguir mayusculas', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .get('/pacientes?texto=juan')
        .expect(200);

      const nombres = (respuesta.body.items as Array<{ nombreCompleto: string }>)
        .map((p) => p.nombreCompleto);
      expect(nombres).toContain('Juan Perez');
    });

    it('un odontologo tambien puede consultar el padron', async () => {
      const odontologo = await sesionDe(EMAIL_ODONTOLOGO);
      await como(odontologo).get('/pacientes').expect(200);
    });

    it('rechaza con 400 una pagina que no es un entero', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      await como(recepcion).get('/pacientes?pagina=abc').expect(400);
    });

    it('rechaza con 400 pagina 0: la paginacion es 1-based', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      await como(recepcion).get('/pacientes?pagina=0').expect(400);
    });

    it('un tamanoPagina desmedido se acota en vez de materializar el padron', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .get('/pacientes?tamanoPagina=1000000')
        .expect(200);

      // El caso de uso lo recorta al techo duro (ASVS V13.2.2).
      expect(respuesta.body.tamanoPagina).toBe(100);
    });
  });

  // ------------------------------------------------------------------
  describe('5. Rectificacion de datos (PATCH /pacientes/:id)', () => {
    it('el titular corrige su propio nombre (Habeas Data)', async () => {
      const pacienteA = await sesionDe(EMAIL_PACIENTE_A);

      const respuesta = await como(pacienteA)
        .patch(`/pacientes/${fichaA}`)
        .send({ nombreCompleto: 'Maria Jose Quispe' })
        .expect(200);

      expect(respuesta.body.nombreCompleto).toBe('Maria Jose Quispe');
    });

    it('un campo ausente NO borra el telefono existente', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const antes = await prisma.paciente.findUnique({ where: { id: fichaA } });
      expect(antes?.telefonoContacto).not.toBeNull();

      const respuesta = await como(recepcion)
        .patch(`/pacientes/${fichaA}`)
        .send({ nombreCompleto: 'Maria J. Quispe' })
        .expect(200);

      // La distincion ausente / null es toda la semantica del PATCH: sin ella,
      // corregir el nombre borraria el telefono del paciente.
      expect(respuesta.body.telefonoContacto).toBe(antes?.telefonoContacto);
    });

    it('enviar telefonoContacto: null SI lo borra', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .patch(`/pacientes/${fichaA}`)
        .send({ telefonoContacto: null })
        .expect(200);

      expect(respuesta.body.telefonoContacto).toBeNull();
    });

    it('nunca deja reasignar la ficha a otra cuenta', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // usuarioId no esta en el DTO, asi que forbidNonWhitelisted lo rechaza de
      // plano. El vinculo con la cuenta es la identidad de la ficha, no un dato
      // editable por el mismo endpoint que corrige un telefono.
      await como(recepcion)
        .patch(`/pacientes/${fichaA}`)
        .send({ usuarioId: ids[EMAIL_PACIENTE_B] })
        .expect(400);

      const enBase = await prisma.paciente.findUnique({ where: { id: fichaA } });
      expect(enBase?.usuarioId).toBe(ids[EMAIL_PACIENTE_A]);
    });

    it('rechaza con 400 un id que no es UUID', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      await como(recepcion)
        .patch('/pacientes/no-es-un-uuid')
        .send({ nombreCompleto: 'Da Igual' })
        .expect(400);
    });

    it('devuelve 404 sobre una ficha inexistente', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      await como(recepcion)
        .patch('/pacientes/11111111-1111-4111-8111-111111111111')
        .send({ nombreCompleto: 'Fantasma' })
        .expect(404);
    });
  });
});
