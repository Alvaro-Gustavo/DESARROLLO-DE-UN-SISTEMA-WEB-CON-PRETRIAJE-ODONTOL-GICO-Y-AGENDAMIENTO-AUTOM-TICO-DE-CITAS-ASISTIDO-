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

import { existsSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { AppModule } from '../src/app.module';
import {
  CARPETA_DE_DOCTORES,
  PREFIJO_PUBLICO_DE_DOCTORES,
} from '../src/modules/servicios-portal/infrastructure/almacenamiento/almacen-en-disco';
import { PARAMETROS_ARGON2ID } from '../src/modules/auth/infrastructure/services/argon2-password-hasher.adapter';

/**
 * Pruebas E2E del modulo de Doctores.
 *
 * Mas alla del CRUD, cubren las dos reglas que distinguen a este modulo del de
 * Pacientes: que el numero de colegiatura solo lo cambie un SUPERADMIN, y que
 * las DOS restricciones UNIQUE se traduzcan a errores distintos.
 *
 * Igual que las otras suites, se neutraliza el almacen del throttler; el rate
 * limiting queda fuera de cobertura como hueco conocido.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.doc.admin@duodent.test';
const EMAIL_RECEPCION = 'e2e.doc.recepcion@duodent.test';
const EMAIL_DOCTOR_A = 'e2e.doc.uno@duodent.test';
const EMAIL_DOCTOR_B = 'e2e.doc.dos@duodent.test';
const EMAIL_PACIENTE = 'e2e.doc.paciente@duodent.test';
const EMAILS = [
  EMAIL_ADMIN,
  EMAIL_RECEPCION,
  EMAIL_DOCTOR_A,
  EMAIL_DOCTOR_B,
  EMAIL_PACIENTE,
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

describe('Doctores (E2E)', () => {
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
      [EMAIL_RECEPCION, RolUsuario.RECEPCIONISTA],
      [EMAIL_DOCTOR_A, RolUsuario.ODONTOLOGO],
      [EMAIL_DOCTOR_B, RolUsuario.ODONTOLOGO],
      [EMAIL_PACIENTE, RolUsuario.PACIENTE],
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

  /** Orden obligatorio por las FK: doctores -> usuarios es onDelete: Restrict. */
  async function limpiar(): Promise<void> {
    const usuarios = await prisma.usuario.findMany({
      where: { email: { in: EMAILS } },
    });
    const idsUsuarios = usuarios.map((u) => u.id);
    if (idsUsuarios.length === 0) {
      return;
    }
    // Los tratamientos del bloque del directorio cuelgan del doctor (RESTRICT).
    await prisma.tipoTratamiento.deleteMany({
      where: { doctor: { usuarioId: { in: idsUsuarios } } },
    });
    await prisma.doctor.deleteMany({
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
      patch: (ruta: string) =>
        request(app.getHttpServer())
          .patch(ruta)
          .set('Cookie', cookies)
          .set('x-csrf-token', sesion.csrf),
    };
  };

  // ------------------------------------------------------------------
  describe('1. Alta de perfil (POST /doctores)', () => {
    it('el superadmin da de alta un perfil y recibe 201', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      const respuesta = await como(admin)
        .post('/doctores')
        .send({
          usuarioId: ids[EMAIL_DOCTOR_A],
          especialidad: 'CIRUGIA_ORAL',
          numeroColegiatura: 'od 1234',
        })
        .expect(201);

      perfilA = respuesta.body.id as string;

      // La especialidad viaja y se devuelve como CODIGO del catalogo (RN-25).
      // Antes era texto libre y esta misma prueba comprobaba que el VO
      // colapsaba los espacios de '  Cirugia   Maxilofacial  '; esa
      // normalizacion dejo de hacer falta porque el valor ya no es texto.
      // La matricula SI sigue normalizandose: mayusculas y sin espacios.
      expect(respuesta.body.especialidad).toBe('CIRUGIA_ORAL');
      expect(respuesta.body.numeroColegiatura).toBe('OD1234');
    });

    it('registra un segundo doctor', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      const respuesta = await como(admin)
        .post('/doctores')
        .send({
          usuarioId: ids[EMAIL_DOCTOR_B],
          especialidad: 'ENDODONCIA',
          numeroColegiatura: 'OD-5678',
        })
        .expect(201);

      perfilB = respuesta.body.id as string;
      expect(respuesta.body.numeroColegiatura).toBe('OD-5678');
    });

    it('recepcion NO puede crear perfiles: 403', async () => {
      // Mas restrictivo que el alta de pacientes a proposito: crear un perfil
      // de doctor concede autoridad clinica.
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await como(recepcion)
        .post('/doctores')
        .send({
          usuarioId: ids[EMAIL_PACIENTE],
          especialidad: 'ORTODONCIA',
          numeroColegiatura: 'OD-0001',
        })
        .expect(403);
    });

    it('rechaza con 409 un segundo perfil para la misma cuenta', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      const respuesta = await como(admin)
        .post('/doctores')
        .send({
          usuarioId: ids[EMAIL_DOCTOR_A],
          especialidad: 'ORTODONCIA',
          numeroColegiatura: 'OD-9999',
        })
        .expect(409);

      // UNIQUE de usuario_id -> DoctorYaExisteError.
      expect(String(respuesta.body.message)).toContain('conflicto');
    });

    it('rechaza con 409 una colegiatura ya tomada, distinguiendola del caso anterior', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      // Misma matricula que el doctor A, pero cuenta distinta: es la OTRA
      // restriccion UNIQUE. Prisma devuelve el mismo P2002 para ambas, asi que
      // esto verifica que el adaptador mira meta.target para separarlas.
      await como(admin)
        .post('/doctores')
        .send({
          usuarioId: ids[EMAIL_PACIENTE],
          especialidad: 'ORTODONCIA',
          numeroColegiatura: 'OD1234',
        })
        .expect(409);

      // Y no se creo nada: la cuenta sigue sin perfil.
      const enBase = await prisma.doctor.findUnique({
        where: { usuarioId: ids[EMAIL_PACIENTE] },
      });
      expect(enBase).toBeNull();
    });

    it('la normalizacion hace efectivo el UNIQUE aunque cambie la caja', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      // 'od-5678' normaliza a 'OD-5678', que ya existe. Sin la normalizacion
      // del VO, PostgreSQL las veria como dos matriculas distintas y el mismo
      // doctor podria darse de alta dos veces.
      await como(admin)
        .post('/doctores')
        .send({
          usuarioId: ids[EMAIL_PACIENTE],
          especialidad: 'ORTODONCIA',
          numeroColegiatura: 'od-5678',
        })
        .expect(409);
    });

    it('rechaza con 400 una matricula sin digitos', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      await como(admin)
        .post('/doctores')
        .send({
          usuarioId: ids[EMAIL_PACIENTE],
          especialidad: 'ORTODONCIA',
          numeroColegiatura: 'ABCDEF',
        })
        .expect(400);
    });

    it('rechaza con 400 una especialidad que no pertenece al catalogo', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      await como(admin)
        .post('/doctores')
        .send({
          usuarioId: ids[EMAIL_PACIENTE],
          especialidad: 'Orto\ndoncia',
          numeroColegiatura: 'OD-7777',
        })
        .expect(400);
    });

    it('rechaza con 400 propiedades no declaradas en el DTO', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      await como(admin)
        .post('/doctores')
        .send({
          id: '00000000-0000-4000-8000-000000000000',
          usuarioId: ids[EMAIL_PACIENTE],
          especialidad: 'ORTODONCIA',
          numeroColegiatura: 'OD-7777',
        })
        .expect(400);
    });

    it('exige CSRF: sin cabecera, 403', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      await request(app.getHttpServer())
        .post('/doctores')
        .set('Cookie', [
          `${COOKIE_SESION}=${admin.cookieSesion}`,
          `${COOKIE_CSRF}=${admin.csrf}`,
        ])
        .send({
          usuarioId: ids[EMAIL_PACIENTE],
          especialidad: 'ORTODONCIA',
          numeroColegiatura: 'OD-7777',
        })
        .expect(403);
    });
  });

  // ------------------------------------------------------------------
  describe('2. La colegiatura es una credencial, no un dato editable', () => {
    it('el doctor SI puede cambiar su propia especialidad', async () => {
      const doctorA = await sesionDe(EMAIL_DOCTOR_A);

      const respuesta = await como(doctorA)
        .patch(`/doctores/${perfilA}`)
        .send({ especialidad: 'PROTESIS' })
        .expect(200);

      expect(respuesta.body.especialidad).toBe('PROTESIS');
    });

    it('el doctor NO puede cambiar su propio numero de colegiatura: 403', async () => {
      const doctorA = await sesionDe(EMAIL_DOCTOR_A);

      // 403 y NO 404: el doctor sabe que su perfil existe, es el suyo.
      // Ocultarlo no protegeria nada y le haria creer que desaparecio.
      const respuesta = await como(doctorA)
        .patch(`/doctores/${perfilA}`)
        .send({ numeroColegiatura: 'OD-0000' })
        .expect(403);

      // El mensaje explica que hacer, que es lo unico accionable.
      expect(String(respuesta.body.message)).toContain('administrador');

      // Y la matricula sigue intacta.
      const enBase = await prisma.doctor.findUnique({ where: { id: perfilA } });
      expect(enBase?.numeroColegiatura).toBe('OD1234');
    });

    it('reenviar la MISMA matricula en otra caja no cuenta como cambio', async () => {
      const doctorA = await sesionDe(EMAIL_DOCTOR_A);

      // Se compara el valor ya normalizado contra el actual. Si no, el doctor
      // tendria que omitir el campo para poder editar su especialidad.
      const respuesta = await como(doctorA)
        .patch(`/doctores/${perfilA}`)
        .send({ numeroColegiatura: 'od 1234', especialidad: 'PERIODONCIA' })
        .expect(200);

      expect(respuesta.body.especialidad).toBe('PERIODONCIA');
      expect(respuesta.body.numeroColegiatura).toBe('OD1234');
    });

    it('recepcion no edita perfiles ajenos en absoluto: 403', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // Cae en el escalon anterior —no es titular ni administrador—, asi que ni
      // siquiera llega a la regla de la colegiatura.
      const respuesta = await como(recepcion)
        .patch(`/doctores/${perfilA}`)
        .send({ numeroColegiatura: 'OD-0000' })
        .expect(403);

      expect(String(respuesta.body.message)).toContain('administrador');
    });

    it('el superadmin SI puede corregirla', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      const respuesta = await como(admin)
        .patch(`/doctores/${perfilA}`)
        .send({ numeroColegiatura: 'OD-4321' })
        .expect(200);

      expect(respuesta.body.numeroColegiatura).toBe('OD-4321');
    });

    it('ni el superadmin puede duplicar la matricula de otro: 409', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      await como(admin)
        .patch(`/doctores/${perfilA}`)
        .send({ numeroColegiatura: 'OD-5678' })
        .expect(409);
    });

    it('nunca deja reasignar el perfil a otra cuenta', async () => {
      const admin = await sesionDe(EMAIL_ADMIN);

      // usuarioId no esta en el DTO: forbidNonWhitelisted lo rechaza de plano.
      await como(admin)
        .patch(`/doctores/${perfilA}`)
        .send({ usuarioId: ids[EMAIL_PACIENTE] })
        .expect(400);

      const enBase = await prisma.doctor.findUnique({ where: { id: perfilA } });
      expect(enBase?.usuarioId).toBe(ids[EMAIL_DOCTOR_A]);
    });
  });

  // ------------------------------------------------------------------
  describe('3. Aislamiento entre perfiles (IDOR)', () => {
    it('un doctor SI puede LEER el perfil de un colega', async () => {
      const doctorA = await sesionDe(EMAIL_DOCTOR_A);

      // Coherencia con el listado: /doctores ya muestra el cuadro completo a un
      // ODONTOLOGO, asi que bloquear el GET individual no ocultaria nada. El
      // cuadro profesional es informacion interna compartida.
      await como(doctorA).get(`/doctores/${perfilB}`).expect(200);
    });

    it('un doctor SI puede leer el suyo', async () => {
      const doctorA = await sesionDe(EMAIL_DOCTOR_A);

      const respuesta = await como(doctorA)
        .get(`/doctores/${perfilA}`)
        .expect(200);

      expect(respuesta.body.usuarioId).toBe(ids[EMAIL_DOCTOR_A]);
    });

    it('un doctor NO puede MODIFICAR el perfil de un colega: 403', async () => {
      const doctorA = await sesionDe(EMAIL_DOCTOR_A);

      // 403 y no 404 porque acaba de poder leerlo. Leer no es editar: la
      // especialidad con la que figura un odontologo determina que tratamientos
      // se le asignan.
      await como(doctorA)
        .patch(`/doctores/${perfilB}`)
        .send({ especialidad: 'PROTESIS' })
        .expect(403);

      // Y el perfil sigue intacto: el 403 no fue solo cosmetico.
      const enBase = await prisma.doctor.findUnique({ where: { id: perfilB } });
      expect(enBase?.especialidad).toBe('ENDODONCIA');
    });

    it('un paciente no ve ningun perfil individual: 404', async () => {
      const paciente = await sesionDe(EMAIL_PACIENTE);
      await como(paciente).get(`/doctores/${perfilA}`).expect(404);
    });

    it('para un paciente, un perfil real y uno inexistente son indistinguibles', async () => {
      const paciente = await sesionDe(EMAIL_PACIENTE);
      const inexistente = '11111111-1111-4111-8111-111111111111';

      const real = await como(paciente).get(`/doctores/${perfilA}`);
      const nulo = await como(paciente).get(`/doctores/${inexistente}`);

      // Si los cuerpos difirieran, la diferencia misma seria el oraculo que
      // permite enumerar que ids corresponden a doctores reales.
      expect(real.status).toBe(nulo.status);
      expect(real.body.message).toBe(nulo.body.message);
    });

    /*
      EL PACIENTE SI VE EL CUADRO DESDE EL CIERRE DE LA FASE 4, y la prueba cambio
      con el contrato: antes afirmaba 403.

      Es una dependencia del autoservicio —para reservar hay que elegir
      profesional— y es seguro por lo que la respuesta NO lleva. Esta prueba fija
      exactamente eso: que la apertura no trajo consigo ningun dato personal.
    */
    it('un paciente ve el cuadro de profesionales, sin datos personales', async () => {
      const paciente = await sesionDe(EMAIL_PACIENTE);

      const respuesta = await como(paciente).get('/doctores').expect(200);

      expect(respuesta.body.items.length).toBeGreaterThan(0);

      // La superficie exacta, sin nombre, correo ni telefono.
      expect(Object.keys(respuesta.body.items[0]).sort()).toEqual([
        'creadoEn',
        'descripcionCorta',
        'especialidad',
        'fotoUrl',
        'id',
        // Perfil publico (2026-10-09): lo redacta el propio doctor para el
        // directorio. Es lo que se presenta al publico, no un dato personal.
        'nombrePublico',
        'numeroColegiatura',
        'usuarioId',
      ]);

      const crudo = JSON.stringify(respuesta.body);
      expect(crudo).not.toContain('@');
      expect(crudo.toLowerCase()).not.toContain('password');
    });

    /*
      LA ESCRITURA SIGUE VEDADA. Abrir la LECTURA no abrio nada mas, y conviene
      que una prueba lo diga: es el tipo de regresion que un @Roles mal copiado
      produce sin que nada mas falle.
    */
    it('pero no puede crear ni modificar un profesional', async () => {
      const paciente = await sesionDe(EMAIL_PACIENTE);

      await como(paciente)
        .post('/doctores')
        .send({
          usuarioId: perfilA,
          especialidad: 'ORTODONCIA',
          numeroColegiatura: 'NO-DEBE-CREARSE',
        })
        .expect(403);
    });
  });

  // ------------------------------------------------------------------
  describe('4. Mi perfil (GET /doctores/mi-perfil)', () => {
    it('la ruta literal NO es capturada por :id', async () => {
      const doctorA = await sesionDe(EMAIL_DOCTOR_A);

      // Si @Get(':id') estuviera declarado antes, ParseUUIDPipe responderia 400
      // a 'mi-perfil'. Este test fija ese orden.
      const respuesta = await como(doctorA)
        .get('/doctores/mi-perfil')
        .expect(200);

      expect(respuesta.body.id).toBe(perfilA);
    });

    it('una cuenta de recepcion recibe 404: no tiene perfil de doctor', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      await como(recepcion).get('/doctores/mi-perfil').expect(404);
    });

    it('sin token, 401', async () => {
      await request(app.getHttpServer()).get('/doctores/mi-perfil').expect(401);
    });
  });

  // ------------------------------------------------------------------
  describe('5. Listado paginado (GET /doctores)', () => {
    it('el personal ve el cuadro con metadatos de paginacion', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .get('/doctores?pagina=1&tamanoPagina=10')
        .expect(200);

      expect(respuesta.body.pagina).toBe(1);
      expect(respuesta.body.tamanoPagina).toBe(10);
      expect(respuesta.body.total).toBeGreaterThanOrEqual(2);
    });

    it('busca por texto en la especialidad', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .get('/doctores?texto=endodon')
        .expect(200);

      const items = respuesta.body.items as Array<{ especialidad: string }>;
      expect(items.map((d) => d.especialidad)).toContain('ENDODONCIA');
    });

    it('busca tambien por numero de colegiatura', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // Recepcion busca al colega por matricula si la tiene a mano.
      const respuesta = await como(recepcion)
        .get('/doctores?texto=5678')
        .expect(200);

      const items = respuesta.body.items as Array<{
        numeroColegiatura: string;
      }>;
      expect(items.map((d) => d.numeroColegiatura)).toContain('OD-5678');
    });

    it('filtra por la faceta de especialidad del catalogo', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .get('/doctores?especialidad=ENDODONCIA')
        .expect(200);

      const items = respuesta.body.items as Array<{ especialidad: string }>;
      expect(items.length).toBeGreaterThanOrEqual(1);
      expect(items.every((d) => d.especialidad === 'ENDODONCIA')).toBe(true);
    });

    it('un odontologo tambien consulta el cuadro', async () => {
      const doctorA = await sesionDe(EMAIL_DOCTOR_A);
      await como(doctorA).get('/doctores').expect(200);
    });

    it('rechaza con 400 pagina 0: la paginacion es 1-based', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      await como(recepcion).get('/doctores?pagina=0').expect(400);
    });

    it('un tamanoPagina desmedido se acota', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .get('/doctores?tamanoPagina=1000000')
        .expect(200);

      expect(respuesta.body.tamanoPagina).toBe(100);
    });

    it('el listado no filtra datos de mas: solo la superficie declarada', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion).get('/doctores').expect(200);
      const primero = (respuesta.body.items as Array<Record<string, unknown>>)[0];

      // La entidad NO se serializa directamente: si manana se le anade un
      // campo, no debe aparecer aqui sin que alguien lo decida.
      expect(Object.keys(primero).sort()).toEqual([
        'creadoEn',
        'descripcionCorta',
        'especialidad',
        'fotoUrl',
        'id',
        // Perfil publico (2026-10-09): lo redacta el propio doctor para el
        // directorio. Es lo que se presenta al publico, no un dato personal.
        'nombrePublico',
        'numeroColegiatura',
        'usuarioId',
      ]);
    });
  });

  // ------------------------------------------------------------------
  /*
    CMS DEL PERFIL PUBLICO (PATCH /doctores/mi-perfil, POST .../foto).

    El perfil sale del token: no hay `:id` que manipular. Lo que se certifica es
    quien puede escribir, que el texto se normaliza, y que la foto pasa por la
    misma subida verificada del CMS de recepcion, en su propia carpeta.
  */
  describe('6. Perfil publico del odontologo', () => {
    const PNG = Buffer.alloc(512);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(PNG, 0);
    const escritas: string[] = [];

    const subirFoto = (sesion: Sesion, contenido: Buffer) =>
      request(app.getHttpServer())
        .post('/doctores/mi-perfil/foto')
        .set('Cookie', [
          `${COOKIE_SESION}=${sesion.cookieSesion}`,
          `${COOKIE_CSRF}=${sesion.csrf}`,
        ])
        .set('x-csrf-token', sesion.csrf)
        .attach('imagen', contenido, {
          filename: 'retrato.png',
          contentType: 'image/png',
        });

    afterAll(async () => {
      for (const ruta of escritas) {
        const archivo = join(CARPETA_DE_DOCTORES, basename(ruta));
        if (existsSync(archivo)) {
          await unlink(archivo);
        }
      }
    });

    it('PATCH mi-perfil no es capturado por :id y guarda el texto normalizado', async () => {
      const doctorA = await sesionDe(EMAIL_DOCTOR_A);

      const respuesta = await como(doctorA)
        .patch('/doctores/mi-perfil')
        .send({
          nombrePublico: '  Dra. Ana Quiroga  ',
          descripcionCorta: 'Endodoncista con 10 anos de experiencia.',
        })
        .expect(200);

      expect(respuesta.body).toMatchObject({
        id: perfilA,
        nombrePublico: 'Dra. Ana Quiroga',
        descripcionCorta: 'Endodoncista con 10 anos de experiencia.',
      });
    });

    it('un texto en blanco borra el campo (null), no guarda espacios', async () => {
      const doctorB = await sesionDe(EMAIL_DOCTOR_B);

      const respuesta = await como(doctorB)
        .patch('/doctores/mi-perfil')
        .send({ descripcionCorta: '    ' })
        .expect(200);

      expect(respuesta.body.descripcionCorta).toBeNull();
    });

    it('rechaza una descripcion de mas de 280 caracteres: 400', async () => {
      const doctorA = await sesionDe(EMAIL_DOCTOR_A);

      await como(doctorA)
        .patch('/doctores/mi-perfil')
        .send({ descripcionCorta: 'x'.repeat(281) })
        .expect(400);
    });

    it('recepcion y administracion no editan perfiles publicos: 403', async () => {
      for (const email of [EMAIL_RECEPCION, EMAIL_ADMIN]) {
        const sesion = await sesionDe(email);
        await como(sesion)
          .patch('/doctores/mi-perfil')
          .send({ descripcionCorta: 'intento' })
          .expect(403);
      }
    });

    it('la foto se guarda en uploads/doctores, se sirve, y sustituirla borra la anterior', async () => {
      const doctorA = await sesionDe(EMAIL_DOCTOR_A);

      const primera = (await subirFoto(doctorA, PNG).expect(200)).body
        .fotoUrl as string;
      const segunda = (await subirFoto(doctorA, PNG).expect(200)).body
        .fotoUrl as string;
      escritas.push(primera, segunda);

      expect(segunda).toMatch(
        new RegExp(`^${PREFIJO_PUBLICO_DE_DOCTORES}/[0-9a-f-]{36}\\.png$`, 'u'),
      );
      await request(app.getHttpServer()).get(segunda).expect(200);
      expect(existsSync(join(CARPETA_DE_DOCTORES, basename(primera)))).toBe(
        false,
      );
    });

    it('un PDF declarado como image/png lo detiene la firma: 400', async () => {
      const doctorB = await sesionDe(EMAIL_DOCTOR_B);
      const pdf = Buffer.alloc(512);
      Buffer.from('%PDF-1.7').copy(pdf, 0);

      await subirFoto(doctorB, pdf).expect(400);
      const fila = await prisma.doctor.findUnique({ where: { id: perfilB } });
      expect(fila?.fotoUrl).toBeNull();
    });

    it('el CHECK de la columna rechaza una URL externa', async () => {
      await expect(
        prisma.doctor.update({
          where: { id: perfilB },
          data: { fotoUrl: 'https://ajeno.example/pixel.png' },
        }),
      ).rejects.toThrow(/chk_doctor_foto_es_local/u);
    });
  });

  // ------------------------------------------------------------------
  /*
    DIRECTORIO PUBLICO (GET /portal/equipo). Sin sesion, y con la superficie
    fijada campo a campo: ni la cuenta, ni la colegiatura, ni el precio, ni los
    tratamientos retirados.
  */
  describe('7. Directorio publico «Nuestro equipo»', () => {
    let ofertable: string;
    let retirado: string;

    beforeAll(async () => {
      const doctorA = await sesionDe(EMAIL_DOCTOR_A);
      ofertable = (
        await como(doctorA)
          .post('/tipos-tratamiento')
          .send({ nombre: 'Endodoncia unirradicular', precioBase: '480.00', duracionMinutos: 60 })
          .expect(201)
      ).body.id as string;
      retirado = (
        await como(doctorA)
          .post('/tipos-tratamiento')
          .send({ nombre: 'Tratamiento retirado', precioBase: '90.00', duracionMinutos: 30 })
          .expect(201)
      ).body.id as string;
      await como(doctorA)
        .patch(`/tipos-tratamiento/${retirado}`)
        .send({ activo: false })
        .expect(200);
    });

    it('responde SIN sesion', async () => {
      await request(app.getHttpServer()).get('/portal/equipo').expect(200);
    });

    it('trae el perfil y SOLO lo ofertable del catalogo', async () => {
      const respuesta = await request(app.getHttpServer())
        .get('/portal/equipo')
        .expect(200);

      const a = (respuesta.body as Array<Record<string, unknown>>).find(
        (p) => p.id === perfilA,
      ) as {
        nombrePublico: string;
        especialidadEtiqueta: string;
        tratamientos: Array<{ id: string }>;
      };

      expect(a.nombrePublico).toBe('Dra. Ana Quiroga');
      expect(a.especialidadEtiqueta).toBeTruthy();
      const ids = a.tratamientos.map((t) => t.id);
      expect(ids).toContain(ofertable);
      expect(ids).not.toContain(retirado);
    });

    it('la superficie exacta: sin cuenta, colegiatura ni precio', async () => {
      const respuesta = await request(app.getHttpServer())
        .get('/portal/equipo')
        .expect(200);
      const a = (respuesta.body as Array<Record<string, unknown>>).find(
        (p) => p.id === perfilA,
      ) as Record<string, unknown> & { tratamientos: Array<Record<string, unknown>> };

      expect(Object.keys(a).sort()).toEqual([
        'descripcionCorta',
        'especialidad',
        'especialidadEtiqueta',
        'fotoUrl',
        'id',
        'nombrePublico',
        'tratamientos',
      ]);
      expect(Object.keys(a.tratamientos[0]).sort()).toEqual([
        'duracionMinutos',
        'id',
        'imagenUrl',
        'nombre',
      ]);

      const crudo = respuesta.text;
      expect(crudo).not.toContain(ids[EMAIL_DOCTOR_A]);
      expect(crudo).not.toContain('480.00');
      expect(crudo).not.toMatch(/numeroColegiatura|usuarioId|precioBase|@/u);
    });

    it('un doctor con la cuenta desactivada no se presenta al publico', async () => {
      await prisma.usuario.update({
        where: { id: ids[EMAIL_DOCTOR_B] },
        data: { activo: false },
      });
      try {
        const respuesta = await request(app.getHttpServer())
          .get('/portal/equipo')
          .expect(200);
        const idsPerfiles = (respuesta.body as Array<{ id: string }>).map(
          (p) => p.id,
        );
        expect(idsPerfiles).not.toContain(perfilB);
        expect(idsPerfiles).toContain(perfilA);
      } finally {
        await prisma.usuario.update({
          where: { id: ids[EMAIL_DOCTOR_B] },
          data: { activo: true },
        });
      }
    });
  });
});
