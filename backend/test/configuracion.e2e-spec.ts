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

import { existsSync, readdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { AppModule } from '../src/app.module';
import { PARAMETROS_ARGON2ID } from '../src/modules/auth/infrastructure/services/argon2-password-hasher.adapter';
import {
  CARPETA_DEL_SISTEMA,
  PREFIJO_PUBLICO_DEL_SISTEMA,
} from '../src/modules/servicios-portal/infrastructure/almacenamiento/almacen-en-disco';
import {
  AUDITORIA_PORT,
  AuditoriaPort,
} from '../src/shared/domain/ports/auditoria.port';

/**
 * Pruebas E2E del QR de cobro dinamico (`/configuracion/qr`).
 *
 * LO CENTRAL: un paciente —ni un odontologo— puede cambiar la cuenta a la que
 * pagan los demas pacientes. Se comprueba el 403 y, sobre todo, que no queda
 * nada escrito: ni fila, ni archivo.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.qr.admin@duodent.test';
const EMAIL_RECEPCION = 'e2e.qr.recepcion@duodent.test';
const EMAIL_DOCTOR = 'e2e.qr.doctor@duodent.test';
const EMAIL_PACIENTE = 'e2e.qr.paciente@duodent.test';
const EMAILS = [EMAIL_ADMIN, EMAIL_RECEPCION, EMAIL_DOCTOR, EMAIL_PACIENTE];

const COOKIE_SESION = 'duodent_session';
const COOKIE_CSRF = 'csrf_token';

const PNG = Buffer.alloc(512);
Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(PNG, 0);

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

describe('Configuracion: QR de cobro (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  const escritas: string[] = [];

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
      [EMAIL_DOCTOR, RolUsuario.ODONTOLOGO],
      [EMAIL_PACIENTE, RolUsuario.PACIENTE],
    ];
    for (const [email, rol] of cuentas) {
      await prisma.usuario.create({ data: { email, passwordHash, rol } });
    }
  });

  afterAll(async () => {
    for (const ruta of escritas) {
      await unlink(join(CARPETA_DEL_SISTEMA, basename(ruta))).catch(
        () => undefined,
      );
    }
    if (prisma !== undefined) {
      await limpiar();
      await prisma.$disconnect();
    }
    if (app !== undefined) {
      await app.close();
    }
  });

  async function limpiar(): Promise<void> {
    await prisma.configuracionSistema.deleteMany({});
    const usuarios = await prisma.usuario.findMany({
      where: { email: { in: EMAILS } },
    });
    const ids = usuarios.map((u) => u.id);
    if (ids.length === 0) {
      return;
    }
    await prisma.refreshToken.deleteMany({ where: { usuarioId: { in: ids } } });
    await prisma.sesion.deleteMany({ where: { usuarioId: { in: ids } } });
    await prisma.codigoRecuperacion.deleteMany({ where: { usuarioId: { in: ids } } });
    await prisma.usuario.deleteMany({ where: { id: { in: ids } } });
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

  const subirQr = (sesion: Sesion, contenido: Buffer) =>
    request(app.getHttpServer())
      .post('/configuracion/qr')
      .set('Cookie', [
        `${COOKIE_SESION}=${sesion.cookieSesion}`,
        `${COOKIE_CSRF}=${sesion.csrf}`,
      ])
      .set('x-csrf-token', sesion.csrf)
      .attach('imagen', contenido, {
        filename: 'qr.png',
        contentType: 'image/png',
      });

  const archivosEnCarpeta = (): number =>
    escritas.filter((r) => existsSync(join(CARPETA_DEL_SISTEMA, basename(r))))
      .length;

  it('sin configurar, GET publico (sin sesion) devuelve qrUrl null', async () => {
    const res = await request(app.getHttpServer())
      .get('/configuracion/qr')
      .expect(200);

    expect(res.body).toEqual({ qrUrl: null, actualizadoEn: null });
  });

  it('un PACIENTE recibe 403 y no queda ni fila ni archivo', async () => {
    const paciente = await sesionDe(EMAIL_PACIENTE);
    const enDisco = (): number =>
      existsSync(CARPETA_DEL_SISTEMA)
        ? readdirSync(CARPETA_DEL_SISTEMA).length
        : 0;
    const antes = enDisco();

    await subirQr(paciente, PNG).expect(403);

    expect(enDisco()).toBe(antes);

    expect(await prisma.configuracionSistema.count()).toBe(0);
    const res = await request(app.getHttpServer())
      .get('/configuracion/qr')
      .expect(200);
    expect(res.body.qrUrl).toBeNull();
  });

  it('un ODONTOLOGO tambien recibe 403', async () => {
    const doctor = await sesionDe(EMAIL_DOCTOR);

    await subirQr(doctor, PNG).expect(403);
    expect(await prisma.configuracionSistema.count()).toBe(0);
  });

  it('sin sesion: 401', async () => {
    await request(app.getHttpServer())
      .post('/configuracion/qr')
      .attach('imagen', PNG, { filename: 'qr.png', contentType: 'image/png' })
      .expect(401);
    expect(await prisma.configuracionSistema.count()).toBe(0);
  });

  it('RECEPCION lo sube: se sirve, GET lo devuelve y queda auditado', async () => {
    const recepcion = await sesionDe(EMAIL_RECEPCION);

    const res = await subirQr(recepcion, PNG).expect(200);
    const ruta = res.body.qrUrl as string;
    escritas.push(ruta);

    expect(ruta).toMatch(
      new RegExp(`^${PREFIJO_PUBLICO_DEL_SISTEMA}/[0-9a-f-]{36}\\.png$`, 'u'),
    );
    await request(app.getHttpServer()).get(ruta).expect(200);

    const publico = await request(app.getHttpServer())
      .get('/configuracion/qr')
      .expect(200);
    expect(publico.body.qrUrl).toBe(ruta);

    await app.get<AuditoriaPort>(AUDITORIA_PORT).vaciarPendientes();
    const auditoria = await prisma.auditoriaLog.findFirst({
      where: {
        accion: 'QR_DE_COBRO_REEMPLAZADO',
        metadata: { path: ['nuevo'], equals: ruta },
      },
    });
    expect(auditoria).not.toBeNull();
  });

  it('SUPERADMIN lo reemplaza: ruta nueva y el archivo anterior se conserva', async () => {
    const anterior = (
      await request(app.getHttpServer()).get('/configuracion/qr').expect(200)
    ).body.qrUrl as string;
    const admin = await sesionDe(EMAIL_ADMIN);

    const nueva = (await subirQr(admin, PNG).expect(200)).body.qrUrl as string;
    escritas.push(nueva);

    expect(nueva).not.toBe(anterior);
    expect(archivosEnCarpeta()).toBe(2);
    expect(await prisma.configuracionSistema.count()).toBe(1);
  });

  it('un PDF declarado como image/png lo detiene la firma: 400 y el QR no cambia', async () => {
    const antes = (
      await request(app.getHttpServer()).get('/configuracion/qr').expect(200)
    ).body.qrUrl as string;
    const recepcion = await sesionDe(EMAIL_RECEPCION);
    const pdf = Buffer.alloc(512);
    Buffer.from('%PDF-1.7').copy(pdf, 0);

    await subirQr(recepcion, pdf).expect(400);

    const despues = (
      await request(app.getHttpServer()).get('/configuracion/qr').expect(200)
    ).body.qrUrl as string;
    expect(despues).toBe(antes);
  });

  it('el CHECK de la tabla rechaza una URL externa y una clave desconocida', async () => {
    await expect(
      prisma.configuracionSistema.update({
        where: { clave: 'QR_DE_COBRO' },
        data: { valor: 'https://ajeno.example/qr.png' },
      }),
    ).rejects.toThrow(/chk_configuracion_qr_es_local/u);

    await expect(
      prisma.configuracionSistema.create({
        data: { clave: 'OTRA_COSA', valor: 'x' },
      }),
    ).rejects.toThrow(/chk_configuracion_clave_conocida/u);
  });
});
