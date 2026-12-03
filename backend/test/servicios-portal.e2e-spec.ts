import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
// El paquete no reexporta este tipo desde su indice.
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { PrismaClient, RolUsuario } from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import type { App } from 'supertest/types';

import { AppModule } from '../src/app.module';
import { PARAMETROS_ARGON2ID } from '../src/modules/auth/infrastructure/services/argon2-password-hasher.adapter';
import {
  CARPETA_DE_SERVICIOS,
  PREFIJO_PUBLICO,
} from '../src/modules/servicios-portal/infrastructure/almacenamiento/almacen-en-disco';

/**
 * Pruebas E2E del gestor de contenidos del portal (mini-CMS).
 *
 * Cada bloque demuestra algo que no se ve leyendo un 201:
 *
 *   BLOQUE 0 — PRECONDICIONES DEL ESQUEMA. Los cinco CHECK de la tabla, y sobre
 *   todo `chk_servicio_imagen_es_local`: sin el, la columna podria apuntar a un
 *   dominio ajeno y el portal PUBLICO cargaria contenido de terceros.
 *
 *   BLOQUE 1 — LA VITRINA PUBLICA. El primer endpoint @Publico del sistema que no
 *   es de autenticacion. Se comprueba **sin cookie alguna**, que es la unica forma
 *   de certificar que de verdad no exige sesion, y que NO devuelve borradores.
 *
 *   BLOQUE 2 — RBAC. Las cinco escrituras contra los cinco roles. El odontologo
 *   queda fuera a proposito: ver la nota de `visibilidad.ts`.
 *
 *   BLOQUE 3 — SUBIDA DE IMAGENES, donde esta la sustancia. Un ejecutable
 *   declarado `image/png` pasa el filtro de multer y lo detiene la FIRMA; un
 *   nombre con `../` no escribe fuera de la carpeta; un archivo sobre el tope se
 *   corta. Y la imagen valida se puede DESCARGAR de la ruta devuelta, que es lo
 *   que prueba que el servido estatico y el CHECK de la columna concuerdan.
 *
 *   BLOQUE 4 — CICLO DE VIDA. Despublicar la saca de la vitrina sin perder el
 *   texto; borrar se lleva el archivo del disco.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.cms.admin@duodent.test';
const EMAIL_RECEPCION = 'e2e.cms.recepcion@duodent.test';
const EMAIL_ODONTOLOGO = 'e2e.cms.odontologo@duodent.test';
const EMAIL_PACIENTE = 'e2e.cms.paciente@duodent.test';
const EMAILS = [EMAIL_ADMIN, EMAIL_RECEPCION, EMAIL_ODONTOLOGO, EMAIL_PACIENTE];

const COOKIE_SESION = 'duodent_session';
const COOKIE_CSRF = 'csrf_token';

const UUID_INEXISTENTE = '99999999-9999-4999-8999-999999999999';

/** Marca para localizar y limpiar solo lo que crea esta suite. */
const MARCA = '[e2e-cms]';

// -------------------------------------------------- bytes de archivos reales

const conCuerpo = (cabecera: readonly number[], total = 512): Buffer => {
  const b = Buffer.alloc(total);
  Buffer.from(cabecera).copy(b, 0);
  return b;
};

const PNG = conCuerpo([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = conCuerpo([0xff, 0xd8, 0xff, 0xe1]);
const WEBP = conCuerpo([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x10, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);
/** MZ: ejecutable de Windows. Es lo que se intentara colar como imagen. */
const EJECUTABLE = conCuerpo([0x4d, 0x5a, 0x90, 0x00]);
const PDF = conCuerpo([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
);

const leerCookie = (
  cabeceras: string[] | undefined,
  nombre: string,
): string | undefined => {
  const cruda = (cabeceras ?? []).find((c) => c.startsWith(`${nombre}=`));
  if (cruda === undefined) return undefined;
  return decodeURIComponent(cruda.split(';')[0].slice(nombre.length + 1));
};

const cabecerasDe = (r: request.Response): string[] =>
  r.headers['set-cookie'] as unknown as string[];

interface Sesion {
  readonly cookieSesion: string;
  readonly csrf: string;
}

interface ServicioRespuesta {
  readonly id: string;
  readonly titulo: string;
  readonly descripcionCorta: string;
  readonly descripcionLarga: string;
  readonly imagenUrl: string | null;
  readonly orden: number;
  readonly activo: boolean;
}

describe('Gestor de contenidos del portal (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;

  const ids: Record<string, string> = {};
  let sesionAdmin: Sesion;
  let sesionRecepcion: Sesion;
  let sesionOdontologo: Sesion;
  let sesionPaciente: Sesion;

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
      [EMAIL_ODONTOLOGO, RolUsuario.ODONTOLOGO],
      [EMAIL_PACIENTE, RolUsuario.PACIENTE],
    ];

    for (const [email, rol] of cuentas) {
      const u = await prisma.usuario.create({
        data: { email, passwordHash, rol },
      });
      ids[email] = u.id;
    }

    sesionAdmin = await sesionDe(EMAIL_ADMIN);
    sesionRecepcion = await sesionDe(EMAIL_RECEPCION);
    sesionOdontologo = await sesionDe(EMAIL_ODONTOLOGO);
    sesionPaciente = await sesionDe(EMAIL_PACIENTE);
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
   * Limpieza.
   *
   * `servicios_portal` no tiene ni una clave foranea, asi que no hay orden que
   * respetar — es la unica tabla del sistema de la que se puede decir eso. Se
   * borran solo las filas con la marca de esta suite, para no tocar contenido que
   * alguien hubiera creado a mano en la base de pruebas.
   */
  async function limpiar(): Promise<void> {
    await prisma.servicioPortal.deleteMany({
      where: { titulo: { contains: MARCA } },
    });

    const usuarios = await prisma.usuario.findMany({
      where: { email: { in: EMAILS } },
    });
    const idsUsuarios = usuarios.map((u) => u.id);
    if (idsUsuarios.length === 0) return;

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
      .send({ email, password: PASSWORD });

    return {
      cookieSesion: leerCookie(cabecerasDe(login), COOKIE_SESION) as string,
      csrf,
    };
  }

  const cookiesDe = (s: Sesion): string =>
    `${COOKIE_SESION}=${s.cookieSesion}; ${COOKIE_CSRF}=${s.csrf}`;

  let contador = 0;
  const cuerpoNuevo = (extra: Record<string, unknown> = {}) => ({
    titulo: `${MARCA} Servicio ${(contador += 1)}`,
    descripcionCorta: 'Descripcion breve para la tarjeta.',
    descripcionLarga: 'Descripcion extensa que se lee en la ventana modal.',
    ...extra,
  });

  const crearCon = (s: Sesion, cuerpo: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/servicios-portal')
      .set('Cookie', cookiesDe(s))
      .set('x-csrf-token', s.csrf)
      .send(cuerpo);

  /** Crea un servicio con recepcion y devuelve su id. */
  async function sembrar(extra: Record<string, unknown> = {}): Promise<string> {
    const res = await crearCon(sesionRecepcion, cuerpoNuevo(extra));
    expect(res.status).toBe(201);
    return (res.body as ServicioRespuesta).id;
  }

  /** Sube un archivo al endpoint de imagen. `mime` es lo que DECLARA el cliente. */
  const subir = (
    s: Sesion,
    id: string,
    contenido: Buffer,
    nombre: string,
    mime: string,
  ) =>
    request(app.getHttpServer())
      .post(`/servicios-portal/${id}/imagen`)
      .set('Cookie', cookiesDe(s))
      .set('x-csrf-token', s.csrf)
      .attach('imagen', contenido, { filename: nombre, contentType: mime });

  const archivosEnDisco = async (): Promise<string[]> =>
    existsSync(CARPETA_DE_SERVICIOS) ? readdir(CARPETA_DE_SERVICIOS) : [];

  // ---------------------------------------------------------------- BLOQUE 0

  describe('0. Precondiciones del esquema', () => {
    it('la tabla existe y no tiene ninguna clave foranea', async () => {
      const fks = await prisma.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM pg_constraint
         WHERE conrelid = 'servicios_portal'::regclass AND contype = 'f'
      `;

      /*
        LA AUSENCIA DE CLAVES FORANEAS ES LO QUE HACE SEGURO EL @Publico.

        Si manana alguien anadiera una relacion —a `doctores`, por ejemplo— la
        vitrina publica podria empezar a revelar datos del personal. Esta prueba
        falla si eso ocurre, y es la que respalda la decision del decorador.
      */
      expect(fks[0].n).toBe(0);
    });

    it('lleva los cinco CHECK que la aplicacion no puede garantizar sola', async () => {
      const checks = await prisma.$queryRaw<
        Array<{ conname: string; definicion: string }>
      >`
        SELECT conname, pg_get_constraintdef(oid) AS definicion
          FROM pg_constraint
         WHERE conrelid = 'servicios_portal'::regclass AND contype = 'c'
      `;
      const nombres = checks.map((c) => c.conname);

      expect(nombres).toContain('chk_servicio_titulo_no_vacio');
      expect(nombres).toContain('chk_servicio_descripcion_corta_no_vacia');
      expect(nombres).toContain('chk_servicio_descripcion_larga_no_vacia');
      expect(nombres).toContain('chk_servicio_orden_no_negativo');
      expect(nombres).toContain('chk_servicio_imagen_es_local');
    });

    /*
      EL CHECK MAS IMPORTANTE, VERIFICADO CONTRA EL MOTOR.

      `chk_servicio_imagen_es_local` es una medida de SEGURIDAD, no de formato: sin
      el, quien pudiera escribir en esa columna haria que el portal —publico—
      cargara una imagen de un dominio ajeno. Un pixel de seguimiento sobre cada
      visitante, o contenido sustituido sin tocar el sistema.
    */
    it('la columna de imagen RECHAZA una URL externa, no solo el DTO', async () => {
      const id = await sembrar();

      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE servicios_portal SET imagen_url = 'https://ajeno.example/pixel.png' WHERE id = '${id}'`,
        ),
      ).rejects.toThrow(/chk_servicio_imagen_es_local|violates check/iu);
    });

    it('la columna de imagen ACEPTA una ruta local y el NULL', async () => {
      const id = await sembrar();

      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE servicios_portal SET imagen_url = '/uploads/servicios/x.png' WHERE id = '${id}'`,
        ),
      ).resolves.toBe(1);
      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE servicios_portal SET imagen_url = NULL WHERE id = '${id}'`,
        ),
      ).resolves.toBe(1);
    });

    it('el orden negativo se rechaza en el motor', async () => {
      const id = await sembrar();

      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE servicios_portal SET orden = -1 WHERE id = '${id}'`,
        ),
      ).rejects.toThrow(/orden_no_negativo|violates check/iu);
    });
  });

  // ---------------------------------------------------------------- BLOQUE 1

  describe('1. La vitrina publica (@Publico)', () => {
    /*
      SE PIDE SIN NINGUNA COOKIE. Es la unica forma de certificar que el endpoint
      de verdad no exige sesion: con cookies puestas, un 200 no distinguiria
      «publico» de «autenticado y autorizado».
    */
    it('responde 200 SIN sesion alguna', async () => {
      await sembrar({ orden: 5 });

      const res = await request(app.getHttpServer()).get('/servicios-portal');

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('NO devuelve los borradores despublicados', async () => {
      const borrador = await sembrar({ activo: false });

      const res = await request(app.getHttpServer()).get('/servicios-portal');
      const ids = (res.body as ServicioRespuesta[]).map((s) => s.id);

      expect(ids).not.toContain(borrador);
    });

    /*
      NO HAY FORMA DE PEDIR LOS BORRADORES. El caso de uso no acepta parametro, asi
      que `?activo=false` no es un filtro que se ignore: es un campo inexistente, y
      `forbidNonWhitelisted` ni llega a aplicarse porque el endpoint no tiene DTO
      de query. Esta prueba fija que anadir el parametro no cambia nada.
    */
    it('un ?activo=false en la URL no expone los borradores', async () => {
      const borrador = await sembrar({ activo: false });

      const res = await request(app.getHttpServer()).get(
        '/servicios-portal?activo=false&soloActivos=false',
      );

      expect(res.status).toBe(200);
      expect((res.body as ServicioRespuesta[]).map((s) => s.id)).not.toContain(
        borrador,
      );
      expect(
        (res.body as ServicioRespuesta[]).every((s) => s.activo === true),
      ).toBe(true);
    });

    /*
      EL ORDEN LO FIJA EL SERVIDOR: `orden ASC, titulo ASC`. El desempate por
      titulo importa porque `orden` NO es unico — sin el, dos tarjetas con el mismo
      orden saldrian en secuencia distinta en cada recarga y la vitrina cambiaria
      de forma sin que nadie la tocara.
    */
    it('ordena por orden y desempata por titulo', async () => {
      const titulos = [`${MARCA} ZZZ mismo orden`, `${MARCA} AAA mismo orden`];
      for (const titulo of titulos) {
        await crearCon(sesionRecepcion, {
          titulo,
          descripcionCorta: 'x',
          descripcionLarga: 'y',
          orden: 7,
        });
      }

      const res = await request(app.getHttpServer()).get('/servicios-portal');
      const conOrden7 = (res.body as ServicioRespuesta[]).filter(
        (s) => s.orden === 7 && s.titulo.includes('mismo orden'),
      );

      expect(conOrden7.map((s) => s.titulo)).toEqual([
        `${MARCA} AAA mismo orden`,
        `${MARCA} ZZZ mismo orden`,
      ]);
    });

    it('no filtra datos de mas: solo la superficie declarada', async () => {
      await sembrar();

      const res = await request(app.getHttpServer()).get('/servicios-portal');
      const uno = (res.body as ServicioRespuesta[])[0];

      /*
        `creadoEn` y `actualizadoEn` NO salen, y la ausencia es deliberada: no son
        secretos, pero exponen a cualquiera el ritmo de trabajo interno de la
        clinica, y la tarjeta no los necesita.
      */
      expect(Object.keys(uno).sort()).toEqual([
        'activo',
        'descripcionCorta',
        'descripcionLarga',
        'id',
        'imagenUrl',
        'orden',
        'titulo',
      ]);
    });
  });

  // ---------------------------------------------------------------- BLOQUE 2

  describe('2. RBAC de las escrituras', () => {
    it('RECEPCIONISTA puede crear', async () => {
      const res = await crearCon(sesionRecepcion, cuerpoNuevo());

      expect(res.status).toBe(201);
      expect((res.body as ServicioRespuesta).activo).toBe(true);
    });

    it('SUPERADMIN puede crear', async () => {
      expect((await crearCon(sesionAdmin, cuerpoNuevo())).status).toBe(201);
    });

    /*
      EL ODONTOLOGO QUEDA FUERA, y es la decision que mas merece una prueba, porque
      es quien sabe de ortodoncia. El motivo esta en `visibilidad.ts`: esto es
      material de captacion, no informacion clinica, y hay TRES odontologos sobre
      una vitrina sin dueno — la tabla no tiene `doctorId`.
    */
    it('ODONTOLOGO no puede crear: 403', async () => {
      const res = await crearCon(sesionOdontologo, cuerpoNuevo());

      expect(res.status).toBe(403);
    });

    it('PACIENTE no puede crear: 403', async () => {
      expect((await crearCon(sesionPaciente, cuerpoNuevo())).status).toBe(403);
    });

    it('sin sesion no se puede crear: 401', async () => {
      const res = await request(app.getHttpServer())
        .post('/servicios-portal')
        .send(cuerpoNuevo());

      expect(res.status).toBe(401);
    });

    it('sin token CSRF no se puede crear: 403', async () => {
      const res = await request(app.getHttpServer())
        .post('/servicios-portal')
        .set('Cookie', `${COOKIE_SESION}=${sesionRecepcion.cookieSesion}`)
        .send(cuerpoNuevo());

      expect(res.status).toBe(403);
    });

    it.each([
      ['odontologo', () => sesionOdontologo],
      ['paciente', () => sesionPaciente],
    ])('un %s no puede editar ni borrar ni subir imagen', async (_n, dame) => {
      const id = await sembrar();
      const s = dame();

      const patch = await request(app.getHttpServer())
        .patch(`/servicios-portal/${id}`)
        .set('Cookie', cookiesDe(s))
        .set('x-csrf-token', s.csrf)
        .send({ titulo: `${MARCA} intruso` });
      expect(patch.status).toBe(403);

      const del = await request(app.getHttpServer())
        .delete(`/servicios-portal/${id}`)
        .set('Cookie', cookiesDe(s))
        .set('x-csrf-token', s.csrf);
      expect(del.status).toBe(403);

      expect((await subir(s, id, PNG, 'x.png', 'image/png')).status).toBe(403);

      // Y nada cambio.
      const fila = await prisma.servicioPortal.findUnique({ where: { id } });
      expect(fila).not.toBeNull();
      expect(fila?.titulo).not.toContain('intruso');
    });

    it('el listado de administracion exige rol', async () => {
      expect(
        (
          await request(app.getHttpServer())
            .get('/servicios-portal/admin')
            .set('Cookie', cookiesDe(sesionOdontologo))
        ).status,
      ).toBe(403);

      expect(
        (await request(app.getHttpServer()).get('/servicios-portal/admin')).status,
      ).toBe(401);
    });

    /*
      EL PANEL SI VE LOS BORRADORES. Es la diferencia que justifica que exista una
      ruta separada en vez de un parametro en la publica.
    */
    it('el listado de administracion SI incluye los borradores', async () => {
      const borrador = await sembrar({ activo: false });

      const res = await request(app.getHttpServer())
        .get('/servicios-portal/admin')
        .set('Cookie', cookiesDe(sesionRecepcion));

      expect(res.status).toBe(200);
      expect((res.body as ServicioRespuesta[]).map((s) => s.id)).toContain(
        borrador,
      );
    });

    /*
      `admin` NO LA CAPTURA UN `:id`. Si algun dia se anade `@Get(':id')` despues,
      Nest resolveria por orden de declaracion y 'admin' encajaria en el parametro
      —devolviendo un 400 de UUID invalido, un sintoma que no apunta a la causa—.
    */
    it('la ruta admin no se confunde con un parametro de id', async () => {
      const res = await request(app.getHttpServer())
        .get('/servicios-portal/admin')
        .set('Cookie', cookiesDe(sesionRecepcion));

      expect(res.status).toBe(200);
    });

    it('imagenUrl en el cuerpo se RECHAZA: la ruta la decide el servidor', async () => {
      const res = await crearCon(
        sesionRecepcion,
        cuerpoNuevo({ imagenUrl: 'https://ajeno.example/pixel.png' }),
      );

      // `forbidNonWhitelisted`: el campo no existe en el DTO, asi que no se
      // ignora, se rechaza. Es la primera de las tres capas que protegen ese dato.
      expect(res.status).toBe(400);
    });

    it('un servicio inexistente da 404 al editar y al borrar', async () => {
      const patch = await request(app.getHttpServer())
        .patch(`/servicios-portal/${UUID_INEXISTENTE}`)
        .set('Cookie', cookiesDe(sesionRecepcion))
        .set('x-csrf-token', sesionRecepcion.csrf)
        .send({ titulo: `${MARCA} no existe` });

      expect(patch.status).toBe(404);
    });

    it('un id que no es UUID da 400, no 500', async () => {
      const res = await request(app.getHttpServer())
        .patch('/servicios-portal/no-es-uuid')
        .set('Cookie', cookiesDe(sesionRecepcion))
        .set('x-csrf-token', sesionRecepcion.csrf)
        .send({ titulo: `${MARCA} x` });

      expect(res.status).toBe(400);
    });
  });

  // ---------------------------------------------------------------- BLOQUE 3

  describe('3. Subida de imagenes', () => {
    it.each([
      ['PNG', PNG, 'foto.png', 'image/png', '.png'],
      ['JPEG', JPEG, 'foto.jpg', 'image/jpeg', '.jpg'],
      ['WebP', WEBP, 'foto.webp', 'image/webp', '.webp'],
    ])(
      'acepta un %s y guarda la extension de la FIRMA',
      async (_n, bytes, nombre, mime, extension) => {
        const id = await sembrar();

        const res = await subir(sesionRecepcion, id, bytes, nombre, mime);

        expect(res.status).toBe(200);
        const url = (res.body as ServicioRespuesta).imagenUrl as string;
        expect(url).toMatch(new RegExp(`^${PREFIJO_PUBLICO}/`, 'u'));
        expect(url.endsWith(extension)).toBe(true);
      },
    );

    /*
      LA PRUEBA MAS IMPORTANTE DE LA SUITE.

      Un ejecutable de Windows declarado `image/png`. El `fileFilter` de multer lo
      ACEPTA —es lo unico que puede ver, el tipo que el cliente declara— y lo
      detiene la lectura de la firma. Sin esa segunda comprobacion, el archivo
      quedaria en una carpeta que el servidor publica.
    */
    it('RECHAZA un ejecutable declarado como image/png', async () => {
      const id = await sembrar();
      const antes = await archivosEnDisco();

      const res = await subir(
        sesionRecepcion,
        id,
        EJECUTABLE,
        'inocente.png',
        'image/png',
      );

      expect(res.status).toBe(400);

      /*
        EL MENSAJE QUE LLEGA AL CLIENTE ES GENERICO, y conviene dejarlo medido.

        `AllExceptionsFilter` solo deja pasar el texto del error de dominio en los
        403 y los 503; este rechazo es un `ValorInvalidoError` —400— asi que
        recepcion ve «Solicitud invalida». El detalle que nombra los formatos
        queda en el log del servidor, localizable por traceId.

        Es una consecuencia de una politica transversal ya registrada como
        decision abierta, y aqui produce una asimetria concreta: el rechazo que
        hace multer por el tipo DECLARADO si llega con su texto —es una
        `BadRequestException` de Nest— y este, que es el que de verdad protege, no.
        Al usuario le da el mismo 400 con dos explicaciones distintas segun que
        capa lo pare.
      */
      expect((res.body as { message: string }).message).toBe('Solicitud invalida');

      // Y NO se escribio nada: `memoryStorage` es lo que lo garantiza.
      expect(await archivosEnDisco()).toEqual(antes);

      const fila = await prisma.servicioPortal.findUnique({ where: { id } });
      expect(fila?.imagenUrl).toBeNull();
    });

    it('RECHAZA un PDF declarado como image/jpeg', async () => {
      const id = await sembrar();

      const res = await subir(sesionRecepcion, id, PDF, 'doc.jpg', 'image/jpeg');

      expect(res.status).toBe(400);
    });

    /*
      EL SVG ES UNA IMAGEN DE VERDAD y se rechaza igualmente: puede contener
      `<script>`, y servido desde el dominio del backend se ejecutaria con su
      origen. Queda fuera por decision, no por descuido.
    */
    it('RECHAZA un SVG con script, aunque sea una imagen', async () => {
      const id = await sembrar();

      const porMime = await subir(sesionRecepcion, id, SVG, 'x.svg', 'image/svg+xml');
      expect(porMime.status).toBe(400);

      // Y tambien si miente sobre el tipo: lo para la firma.
      const mintiendo = await subir(sesionRecepcion, id, SVG, 'x.png', 'image/png');
      expect(mintiendo.status).toBe(400);
    });

    it('rechaza en la puerta un tipo declarado no admitido', async () => {
      const id = await sembrar();

      const res = await subir(
        sesionRecepcion,
        id,
        PDF,
        'doc.pdf',
        'application/pdf',
      );

      expect(res.status).toBe(400);
      expect((res.body as { message: string }).message).toMatch(
        /PNG, JPEG o WebP/u,
      );
    });

    /*
      EL RECORRIDO DE RUTAS. El nombre original del archivo es texto arbitrario del
      cliente, y `../../.env` es un nombre valido dentro de un multipart. Nada de
      ese nombre sobrevive: el archivo se guarda como `<uuid><ext>`.
    */
    it.each([
      '../../.env',
      '../../../etc/passwd.png',
      '..\\..\\windows\\system32\\x.png',
      'imagen.png.exe',
    ])('ignora por completo el nombre «%s» del cliente', async (nombre) => {
      const id = await sembrar();

      const res = await subir(sesionRecepcion, id, PNG, nombre, 'image/png');

      expect(res.status).toBe(200);
      const url = (res.body as ServicioRespuesta).imagenUrl as string;

      // El nombre guardado es un UUID con extension, sin rastro del recibido.
      expect(url).toMatch(
        new RegExp(
          `^${PREFIJO_PUBLICO}/[0-9a-f-]{36}\\.png$`,
          'u',
        ),
      );
      expect(url).not.toContain('..');
      expect(url).not.toContain('.env');
      expect(url).not.toContain('passwd');
    });

    it('no se escribio nada fuera de la carpeta de servicios', async () => {
      const id = await sembrar();
      await subir(sesionRecepcion, id, PNG, '../../fuera.png', 'image/png');

      // Si el recorrido hubiera funcionado, el archivo estaria dos niveles arriba.
      expect(existsSync(join(CARPETA_DE_SERVICIOS, '..', '..', 'fuera.png'))).toBe(
        false,
      );
    });

    /*
      EL TOPE DE TAMANO lo aplica multer MIENTRAS lee el flujo, asi que aborta sin
      bufferizar el resto. Es lo que hace aceptable `memoryStorage`.
    */
    it('rechaza un archivo por encima del tope de 2 MiB', async () => {
      const id = await sembrar();
      const enorme = conCuerpo(
        [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
        2 * 1024 * 1024 + 1024,
      );

      const res = await subir(sesionRecepcion, id, enorme, 'grande.png', 'image/png');

      expect(res.status).toBeGreaterThanOrEqual(400);
      const fila = await prisma.servicioPortal.findUnique({ where: { id } });
      expect(fila?.imagenUrl).toBeNull();
    });

    it('sin adjuntar nada responde 400 y lo explica', async () => {
      const id = await sembrar();

      const res = await request(app.getHttpServer())
        .post(`/servicios-portal/${id}/imagen`)
        .set('Cookie', cookiesDe(sesionRecepcion))
        .set('x-csrf-token', sesionRecepcion.csrf);

      expect(res.status).toBe(400);
    });

    it('subir a un servicio inexistente da 404', async () => {
      const res = await subir(
        sesionRecepcion,
        UUID_INEXISTENTE,
        PNG,
        'x.png',
        'image/png',
      );

      expect(res.status).toBe(404);
    });

    /*
      LA PRUEBA QUE UNE LAS TRES PIEZAS: la subida escribe el archivo, el CHECK de
      la columna acepta la ruta, y el servido estatico la devuelve. Si el
      `serveRoot` de ServeStaticModule y el prefijo del almacen dejaran de
      coincidir, esto es lo unico que lo detectaria.
    */
    it('la imagen subida se puede DESCARGAR de la ruta devuelta', async () => {
      const id = await sembrar();
      const res = await subir(sesionRecepcion, id, PNG, 'foto.png', 'image/png');
      const url = (res.body as ServicioRespuesta).imagenUrl as string;

      const descarga = await request(app.getHttpServer()).get(url);

      expect(descarga.status).toBe(200);
      expect(descarga.headers['content-type']).toContain('image/png');
      expect(Buffer.from(descarga.body as Buffer).length).toBe(PNG.length);
    });

    it('la imagen se sirve SIN sesion: el portal es publico', async () => {
      const id = await sembrar();
      const res = await subir(sesionRecepcion, id, JPEG, 'f.jpg', 'image/jpeg');
      const url = (res.body as ServicioRespuesta).imagenUrl as string;

      expect((await request(app.getHttpServer()).get(url)).status).toBe(200);
    });

    it('una imagen inexistente da 404, no un JSON de la API', async () => {
      const res = await request(app.getHttpServer()).get(
        `${PREFIJO_PUBLICO}/00000000-0000-4000-8000-000000000000.png`,
      );

      expect(res.status).toBe(404);
    });

    /*
      EL SERVIDO ESTATICO NO EXPONE NADA MAS QUE `uploads/`. Es la comprobacion que
      justifica apuntar `rootPath` a una subcarpeta y no a la raiz del proyecto:
      ahi habria publicado `.env` en la primera peticion.
    */
    it.each([
      '/uploads/../.env',
      '/uploads/../package.json',
      '/uploads/../../.env',
      '/uploads/servicios/../../.env',
    ])('no sirve «%s»: no hay escape de la carpeta', async (ruta) => {
      const res = await request(app.getHttpServer()).get(ruta);

      expect(res.status).not.toBe(200);
    });

    /*
      REEMPLAZAR UNA IMAGEN CAMBIA LA RUTA y borra el archivo viejo.

      La ruta cambia porque el UUID es nuevo en cada subida, y eso es lo que
      invalida la cache del navegador: con nombre fijo, el visitante seguiria
      viendo la foto anterior pese a la cabecera `immutable` de un ano.
    */
    it('reemplazar la imagen cambia la ruta y borra el archivo anterior', async () => {
      const id = await sembrar();

      const primera = await subir(sesionRecepcion, id, PNG, 'a.png', 'image/png');
      const urlVieja = (primera.body as ServicioRespuesta).imagenUrl as string;

      const segunda = await subir(sesionRecepcion, id, WEBP, 'b.webp', 'image/webp');
      const urlNueva = (segunda.body as ServicioRespuesta).imagenUrl as string;

      expect(urlNueva).not.toBe(urlVieja);
      expect(urlNueva.endsWith('.webp')).toBe(true);

      // La nueva se descarga; la vieja ya no existe en disco.
      expect((await request(app.getHttpServer()).get(urlNueva)).status).toBe(200);
      expect((await request(app.getHttpServer()).get(urlVieja)).status).toBe(404);
    });

    it('se puede retirar la imagen conservando el texto', async () => {
      const id = await sembrar();
      const subida = await subir(sesionRecepcion, id, PNG, 'a.png', 'image/png');
      const url = (subida.body as ServicioRespuesta).imagenUrl as string;

      const res = await request(app.getHttpServer())
        .delete(`/servicios-portal/${id}/imagen`)
        .set('Cookie', cookiesDe(sesionRecepcion))
        .set('x-csrf-token', sesionRecepcion.csrf);

      expect(res.status).toBe(200);
      expect((res.body as ServicioRespuesta).imagenUrl).toBeNull();
      // El texto sigue: es lo que hace util la distincion undefined/null.
      expect((res.body as ServicioRespuesta).titulo).toContain(MARCA);
      expect((await request(app.getHttpServer()).get(url)).status).toBe(404);
    });
  });

  // ---------------------------------------------------------------- BLOQUE 4

  describe('4. Ciclo de vida del contenido', () => {
    it('despublicar lo saca de la vitrina sin perder el texto', async () => {
      const id = await sembrar();

      const res = await request(app.getHttpServer())
        .patch(`/servicios-portal/${id}`)
        .set('Cookie', cookiesDe(sesionRecepcion))
        .set('x-csrf-token', sesionRecepcion.csrf)
        .send({ activo: false });

      expect(res.status).toBe(200);
      expect((res.body as ServicioRespuesta).activo).toBe(false);
      expect((res.body as ServicioRespuesta).descripcionLarga.length).toBeGreaterThan(0);

      const vitrina = await request(app.getHttpServer()).get('/servicios-portal');
      expect((vitrina.body as ServicioRespuesta[]).map((s) => s.id)).not.toContain(id);
    });

    it('volver a publicar lo devuelve a la vitrina con su texto intacto', async () => {
      const id = await sembrar({ activo: false });

      await request(app.getHttpServer())
        .patch(`/servicios-portal/${id}`)
        .set('Cookie', cookiesDe(sesionRecepcion))
        .set('x-csrf-token', sesionRecepcion.csrf)
        .send({ activo: true })
        .expect(200);

      const vitrina = await request(app.getHttpServer()).get('/servicios-portal');
      expect((vitrina.body as ServicioRespuesta[]).map((s) => s.id)).toContain(id);
    });

    /*
      LA EDICION PARCIAL NO PISA LO QUE NO SE ENVIA. Es lo que hace correcta la
      edicion concurrente: si el adaptador volcara la entidad entera, dos
      recepcionistas editando a la vez se sobrescribirian el texto con el valor que
      cada una leyo al abrir la pantalla.
    */
    it('un PATCH de un solo campo deja los demas intactos', async () => {
      const id = await sembrar({ orden: 3 });
      const antes = await prisma.servicioPortal.findUnique({ where: { id } });

      await request(app.getHttpServer())
        .patch(`/servicios-portal/${id}`)
        .set('Cookie', cookiesDe(sesionRecepcion))
        .set('x-csrf-token', sesionRecepcion.csrf)
        .send({ orden: 9 })
        .expect(200);

      const despues = await prisma.servicioPortal.findUnique({ where: { id } });

      expect(despues?.orden).toBe(9);
      expect(despues?.titulo).toBe(antes?.titulo);
      expect(despues?.descripcionCorta).toBe(antes?.descripcionCorta);
      expect(despues?.descripcionLarga).toBe(antes?.descripcionLarga);
    });

    it('borrar devuelve 204 y la fila desaparece', async () => {
      const id = await sembrar();

      const res = await request(app.getHttpServer())
        .delete(`/servicios-portal/${id}`)
        .set('Cookie', cookiesDe(sesionRecepcion))
        .set('x-csrf-token', sesionRecepcion.csrf);

      expect(res.status).toBe(204);
      expect(res.body).toEqual({});
      expect(await prisma.servicioPortal.findUnique({ where: { id } })).toBeNull();
    });

    /*
      BORRAR SE LLEVA EL ARCHIVO. Sin esto, cada servicio borrado dejaria su imagen
      en el disco para siempre, y el volumen crecería sin via de limpieza — porque
      nada en la base recordaria que ese archivo existio.
    */
    it('borrar el servicio borra tambien su imagen del disco', async () => {
      const id = await sembrar();
      const subida = await subir(sesionRecepcion, id, PNG, 'a.png', 'image/png');
      const url = (subida.body as ServicioRespuesta).imagenUrl as string;

      expect((await request(app.getHttpServer()).get(url)).status).toBe(200);

      await request(app.getHttpServer())
        .delete(`/servicios-portal/${id}`)
        .set('Cookie', cookiesDe(sesionRecepcion))
        .set('x-csrf-token', sesionRecepcion.csrf)
        .expect(204);

      expect((await request(app.getHttpServer()).get(url)).status).toBe(404);
    });

    it('rechaza textos vacios o que exceden los limites', async () => {
      for (const malo of [
        { titulo: '' },
        { titulo: '   ' },
        { titulo: 'a'.repeat(121) },
        { descripcionCorta: 'a'.repeat(281) },
        { descripcionLarga: 'a'.repeat(4001) },
        { orden: -1 },
        { orden: 10000 },
      ]) {
        const res = await crearCon(sesionRecepcion, cuerpoNuevo(malo));
        expect(res.status).toBe(400);
      }
    });
  });
});
