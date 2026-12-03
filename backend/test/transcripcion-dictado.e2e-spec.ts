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
import { AsistenteNoDisponibleError } from '../src/modules/ia/domain/errors/ia.errors';
import {
  TRANSCRIPTOR_PORT,
  type PeticionTranscripcion,
  type RespuestaTranscripcion,
  type TranscriptorPort,
} from '../src/modules/ia/domain/ports/transcriptor.port';
import { TAMANO_MAXIMO_AUDIO_BYTES } from '../src/modules/fichas-clinicas/domain/value-objects/audio-de-dictado.vo';

/**
 * Pruebas E2E de `POST /documentacion-clinica/transcribir` — dictado por voz.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * QUE CERTIFICA ESTA SUITE QUE UN UNITARIO NO PUEDE
 * ────────────────────────────────────────────────────────────────────────────
 *
 *   1. Que multer, con la aplicacion montada, corta en 10 MiB (413) y rechaza
 *      lo que no se declara audio (400) — el limite y el filtro son opciones
 *      del interceptor y solo existen en la cadena HTTP.
 *   2. Que un archivo que SE DECLARA audio pero no lo es se rechaza por su
 *      firma, sin llegar al proveedor.
 *   3. Que la salida invalida del modelo sale como 502 por el filtro global.
 *   4. Que la transcripcion NO PERSISTE NADA, medido contra la base.
 *   5. Que el freno de 5/min funciona DE VERDAD. Es el bloque 6, y es la
 *      primera vez que el proyecto ejerce un `@Throttle` con el almacen real:
 *      todas las demas suites lo neutralizan, y el limite de 10/min de los
 *      endpoints de IA seguia sin cobertura. Va en una aplicacion aparte para
 *      que los rechazos de los bloques anteriores no consuman su cupo.
 *
 * El proveedor se sustituye por un doble de `TRANSCRIPTOR_PORT`, por las mismas
 * tres razones que en la suite del flujo clinico: determinismo, coste, y que sin
 * clave el adaptador real responde 503. El audio REAL contra el proveedor se
 * verifico aparte el 2026-10-07 con grabaciones de `MediaRecorder` en Chromium.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.voz.admin@duodent.test';
const EMAIL_RECEPCION = 'e2e.voz.recepcion@duodent.test';
const EMAIL_ODONTOLOGO = 'e2e.voz.odontologo@duodent.test';
const EMAIL_PACIENTE = 'e2e.voz.paciente@duodent.test';
const EMAILS = [EMAIL_ADMIN, EMAIL_RECEPCION, EMAIL_ODONTOLOGO, EMAIL_PACIENTE];

const COOKIE_SESION = 'duodent_session';
const COOKIE_CSRF = 'csrf_token';
const RUTA = '/documentacion-clinica/transcribir';

const TRANSCRIPCION =
  'La pieza 36 presenta caries oclusal profunda. MARCA-VOZ-E2E';

/** Un WebM con la cabecera EBML exacta que graba Chromium. */
const audioWebm = (tamano = 8192): Buffer => {
  const bytes = Buffer.alloc(tamano);
  Buffer.from([
    0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81,
  ]).copy(bytes);
  return bytes;
};

/** Doble mutable del transcriptor: registra lo recibido y responde a demanda. */
class TranscriptorDePrueba implements TranscriptorPort {
  ultimaPeticion: PeticionTranscripcion | undefined;
  llamadas = 0;
  private respuesta: Record<string, unknown> = { transcripcion: TRANSCRIPCION };
  private debeFallar = false;

  responderCon(datos: Record<string, unknown>): void {
    this.respuesta = datos;
    this.debeFallar = false;
  }

  fallar(): void {
    this.debeFallar = true;
  }

  reiniciar(): void {
    this.ultimaPeticion = undefined;
    this.llamadas = 0;
    this.respuesta = { transcripcion: TRANSCRIPCION };
    this.debeFallar = false;
  }

  transcribirAudio(
    peticion: PeticionTranscripcion,
  ): Promise<RespuestaTranscripcion> {
    this.ultimaPeticion = peticion;
    this.llamadas += 1;

    if (this.debeFallar) {
      // Con la clase del contrato, no con un Error crudo: ver la misma nota en
      // el doble del flujo clinico.
      return Promise.reject(new AsistenteNoDisponibleError());
    }

    return Promise.resolve({ datos: this.respuesta, modelo: 'modelo-e2e' });
  }
}

interface Sesion {
  readonly cookieSesion: string;
  readonly csrf: string;
}

const leerCookie = (
  cabeceras: string[] | undefined,
  nombre: string,
): string | undefined => {
  const cruda = (cabeceras ?? []).find((c) => c.startsWith(`${nombre}=`));
  return cruda?.split(';')[0]?.split('=')[1];
};

const cabecerasDe = (respuesta: request.Response): string[] | undefined =>
  respuesta.headers['set-cookie'] as unknown as string[] | undefined;

const ALMACEN_NEUTRO = {
  increment: (): Promise<ThrottlerStorageRecord> =>
    Promise.resolve({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
};

async function montarAplicacion(
  transcriptor: TranscriptorPort,
  neutralizarFreno: boolean,
): Promise<INestApplication<App>> {
  let constructor = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(TRANSCRIPTOR_PORT)
    .useValue(transcriptor);

  if (neutralizarFreno) {
    constructor = constructor
      .overrideProvider(ThrottlerStorage)
      .useValue(ALMACEN_NEUTRO);
  }

  const modulo: TestingModule = await constructor.compile();
  const app = modulo.createNestApplication<INestApplication<App>>();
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
  return app;
}

async function sesionDe(
  app: INestApplication<App>,
  email: string,
): Promise<Sesion> {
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

/** POST multipart con sesion y CSRF, como lo envia el navegador. */
const subir = (
  app: INestApplication<App>,
  sesion: Sesion,
  audio: Buffer,
  tipo = 'audio/webm;codecs=opus',
  campo = 'audio',
): request.Test =>
  request(app.getHttpServer())
    .post(RUTA)
    .set(
      'Cookie',
      `${COOKIE_SESION}=${sesion.cookieSesion}; ${COOKIE_CSRF}=${sesion.csrf}`,
    )
    .set('x-csrf-token', sesion.csrf)
    .attach(campo, audio, { filename: 'dictado.webm', contentType: tipo });

describe('Transcripcion de dictado por voz (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  const transcriptor = new TranscriptorDePrueba();

  let sesionAdmin: Sesion;
  let sesionRecepcion: Sesion;
  let sesionOdontologo: Sesion;
  let sesionPaciente: Sesion;

  async function limpiar(): Promise<void> {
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

  /** Filas de las tablas que una transcripcion NO debe tocar. */
  async function contarTodo(): Promise<number[]> {
    return Promise.all([
      prisma.fichaClinica.count(),
      prisma.odontogramaPieza.count(),
      prisma.triajeSesion.count(),
    ]);
  }

  beforeAll(async () => {
    app = await montarAplicacion(transcriptor, true);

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
      await prisma.usuario.create({ data: { email, passwordHash, rol } });
    }

    sesionAdmin = await sesionDe(app, EMAIL_ADMIN);
    sesionRecepcion = await sesionDe(app, EMAIL_RECEPCION);
    sesionOdontologo = await sesionDe(app, EMAIL_ODONTOLOGO);
    sesionPaciente = await sesionDe(app, EMAIL_PACIENTE);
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

  beforeEach(() => transcriptor.reiniciar());

  // =========================================================================
  // BLOQUE 1 — El camino feliz devuelve texto y no deja rastro
  // =========================================================================

  describe('1. Transcripcion', () => {
    it('devuelve 200 con el texto crudo, y nada mas', async () => {
      const respuesta = await subir(app, sesionOdontologo, audioWebm());

      expect(respuesta.status).toBe(200);
      expect(respuesta.body).toEqual({ texto: TRANSCRIPCION });
    });

    it('declara al proveedor el tipo de los BYTES, no el que dice el cliente', async () => {
      // Bytes WebM declarados como MP3: el proveedor recibe audio/webm.
      await subir(app, sesionOdontologo, audioWebm(), 'audio/mpeg').expect(200);

      expect(transcriptor.ultimaPeticion?.mime).toBe('audio/webm');
    });

    it('no persiste nada: ni fichas, ni anotaciones, ni sesiones de triaje', async () => {
      const antes = await contarTodo();

      await subir(app, sesionOdontologo, audioWebm()).expect(200);

      expect(await contarTodo()).toEqual(antes);
    });

    it('la transcripcion tampoco queda en la auditoria', async () => {
      await subir(app, sesionOdontologo, audioWebm()).expect(200);

      const filas = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
        `SELECT count(*) AS n FROM auditoria_logs WHERE metadata::text LIKE '%MARCA-VOZ-E2E%'`,
      );
      expect(Number(filas[0].n)).toBe(0);
    });
  });

  // =========================================================================
  // BLOQUE 2 — RBAC: solo el odontologo, y sin que el servidor lea el cuerpo
  // =========================================================================

  describe('2. Solo el odontologo transcribe', () => {
    it.each([
      ['recepcion', () => sesionRecepcion],
      ['administracion', () => sesionAdmin],
      ['el paciente', () => sesionPaciente],
    ])('%s recibe 403 y no llega al proveedor', async (_rol, sesion) => {
      await subir(app, sesion(), audioWebm()).expect(403);

      expect(transcriptor.llamadas).toBe(0);
    });

    it('sin sesion, 401', async () => {
      await request(app.getHttpServer())
        .post(RUTA)
        .attach('audio', audioWebm(), {
          filename: 'dictado.webm',
          contentType: 'audio/webm',
        })
        .expect(401);
    });

    it('sin la cabecera CSRF, 403: el multipart no se salta la proteccion', async () => {
      await request(app.getHttpServer())
        .post(RUTA)
        .set(
          'Cookie',
          `${COOKIE_SESION}=${sesionOdontologo.cookieSesion}; ${COOKIE_CSRF}=${sesionOdontologo.csrf}`,
        )
        .attach('audio', audioWebm(), {
          filename: 'dictado.webm',
          contentType: 'audio/webm',
        })
        .expect(403);

      expect(transcriptor.llamadas).toBe(0);
    });
  });

  // =========================================================================
  // BLOQUE 3 — Lo que multer rechaza en la puerta
  // =========================================================================

  describe('3. Validacion del archivo', () => {
    it('por encima de 10 MiB, 413, sin llegar al proveedor', async () => {
      const respuesta = await subir(
        app,
        sesionOdontologo,
        audioWebm(TAMANO_MAXIMO_AUDIO_BYTES + 1),
      );

      expect(respuesta.status).toBe(413);
      expect(transcriptor.llamadas).toBe(0);
    });

    it('exactamente 10 MiB se acepta: el limite es inclusivo', async () => {
      await subir(
        app,
        sesionOdontologo,
        audioWebm(TAMANO_MAXIMO_AUDIO_BYTES),
      ).expect(200);
    });

    it.each([
      ['una imagen', 'image/png'],
      ['un PDF', 'application/pdf'],
      ['un video', 'video/webm'],
      ['texto', 'text/plain'],
    ])(
      '%s se rechaza con 400 y un mensaje que dice que se espera',
      async (_caso, tipo) => {
        const respuesta = await subir(app, sesionOdontologo, audioWebm(), tipo);

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.message).toContain('WebM, MP4, Ogg o MP3');
        expect(transcriptor.llamadas).toBe(0);
      },
    );

    it('un PDF DISFRAZADO de audio se rechaza por su firma', async () => {
      const pdf = Buffer.alloc(8192);
      Buffer.from('%PDF-1.7').copy(pdf);

      await subir(app, sesionOdontologo, pdf, 'audio/webm').expect(400);

      // El fileFilter lo dejo pasar —solo ve la cabecera— y lo paro la firma.
      expect(transcriptor.llamadas).toBe(0);
    });

    it('una grabacion vacia se rechaza sin gastar la llamada', async () => {
      await subir(app, sesionOdontologo, audioWebm(200)).expect(400);

      expect(transcriptor.llamadas).toBe(0);
    });

    it('un archivo en un campo que no es «audio» se rechaza con 400', async () => {
      // Lo rechaza multer («Unexpected field») antes del controlador: el nombre
      // del campo es parte del contrato.
      const respuesta = await subir(
        app,
        sesionOdontologo,
        audioWebm(),
        'audio/webm',
        'archivo',
      );

      expect(respuesta.status).toBe(400);
      expect(transcriptor.llamadas).toBe(0);
    });
  });

  // =========================================================================
  // BLOQUE 4 — Los fallos del proveedor, con su codigo honesto
  // =========================================================================

  describe('4. Degradacion', () => {
    it('una salida que no es la pactada es 502, no 400', async () => {
      transcriptor.responderCon({
        transcripcion: 'x',
        diagnostico: 'pulpitis irreversible',
      });

      const respuesta = await subir(app, sesionOdontologo, audioWebm());

      expect(respuesta.status).toBe(502);
      expect(respuesta.body.message).toContain('Intente de nuevo');
      // El error no repite lo que devolvio el modelo (ASVS V7.4.1).
      expect(JSON.stringify(respuesta.body)).not.toContain('pulpitis');
    });

    it('sin proveedor, 503 con el mensaje de que se puede seguir sin el', async () => {
      transcriptor.fallar();

      const respuesta = await subir(app, sesionOdontologo, audioWebm());

      expect(respuesta.status).toBe(503);
      expect(respuesta.body.message).toContain('Puede continuar sin el');
    });
  });

  // =========================================================================
  // BLOQUE 5 — El freno de 5/min, con el almacen REAL
  // =========================================================================

  describe('5. Limite de tasa propio del endpoint', () => {
    let appConFreno: INestApplication<App>;
    const transcriptorConFreno = new TranscriptorDePrueba();

    beforeAll(async () => {
      appConFreno = await montarAplicacion(transcriptorConFreno, false);
    });

    afterAll(async () => {
      await appConFreno?.close();
    });

    it('la sexta transcripcion en un minuto recibe 429 y no llega al proveedor', async () => {
      const sesion = await sesionDe(appConFreno, EMAIL_ODONTOLOGO);

      for (let i = 1; i <= 5; i += 1) {
        await subir(appConFreno, sesion, audioWebm()).expect(200);
      }

      const sexta = await subir(appConFreno, sesion, audioWebm());

      expect(sexta.status).toBe(429);
      // Ese es el punto del freno: la sexta no se factura.
      expect(transcriptorConFreno.llamadas).toBe(5);
    });

    it('el freno es por ruta: agotar /transcribir no bloquea el resto de la API', async () => {
      const sesion = await sesionDe(appConFreno, EMAIL_ODONTOLOGO);

      await request(appConFreno.getHttpServer())
        .get('/perfil')
        .set('Cookie', `${COOKIE_SESION}=${sesion.cookieSesion}`)
        .expect(200);
    });
  });
});
