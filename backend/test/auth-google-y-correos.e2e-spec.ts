import {
  ExecutionContext,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
// El paquete no reexporta este tipo desde su indice.
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { PrismaClient, RolUsuario } from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';

import { AppModule } from '../src/app.module';
import type { IdentidadFederada } from '../src/modules/auth/domain/ports/verificador-identidad-federada.port';
import { PARAMETROS_ARGON2ID } from '../src/modules/auth/infrastructure/services/argon2-password-hasher.adapter';
import { FacebookOAuthService } from '../src/modules/auth/infrastructure/services/facebook-oauth.service';
import { GoogleCallbackGuard } from '../src/modules/auth/presentation/guards/google-oauth.guards';
import { DespachadorDeCorreos } from '../src/modules/notificaciones/application/despachador-de-correos.service';
import {
  MensajeDeCorreo,
  TRANSPORTE_DE_CORREO,
  TransporteDeCorreoPort,
} from '../src/modules/notificaciones/domain/ports/transporte-de-correo.port';
import {
  AUDITORIA_PORT,
  AuditoriaPort,
} from '../src/shared/domain/ports/auditoria.port';

/**
 * Pruebas E2E del login con Google (OAuth 2.0) y del motor de correos.
 *
 * LO QUE SE SIMULA, Y SOLO ESO:
 *   - El viaje a Google. `GoogleCallbackGuard` se sustituye por uno que pone en
 *     `request.user` la identidad que Google habria devuelto tras el canje. Todo
 *     lo demas —alta de la cuenta, cookies, redireccion, ficha— es real.
 *   - El envio del correo. `TRANSPORTE_DE_CORREO` es un mock: el despachador
 *     compone y "envia" contra la base real, pero nada sale a la red.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_RECEPCION = 'e2e.goo.recepcion@duodent.test';
const EMAIL_DOCTOR = 'e2e.goo.doctor@duodent.test';
const EMAIL_GOOGLE = 'e2e.goo.nueva.paciente@gmail.test';
const EMAIL_REGISTRO = 'e2e.registro.correo@duodent.test';
const EMAIL_FACEBOOK = 'e2e.registro.facebook@duodent.test';
const EMAILS = [
  EMAIL_RECEPCION,
  EMAIL_DOCTOR,
  EMAIL_GOOGLE,
  EMAIL_REGISTRO,
  EMAIL_FACEBOOK,
];

const COOKIE_SESION = 'duodent_session';
const COOKIE_CSRF = 'csrf_token';
const DIAS = [
  'LUNES',
  'MARTES',
  'MIERCOLES',
  'JUEVES',
  'VIERNES',
  'SABADO',
  'DOMINGO',
] as const;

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
  (respuesta.headers['set-cookie'] as unknown as string[] | undefined) ?? [];

interface Sesion {
  readonly cookieSesion: string;
  readonly csrf: string;
}

/** Dia futuro a las 14:00 UTC (10:00 en La Paz), alineado a la rejilla. */
const diaFuturo = (dias: number): Date => {
  const fecha = new Date();
  fecha.setUTCDate(fecha.getUTCDate() + dias);
  fecha.setUTCHours(14, 0, 0, 0);
  return fecha;
};

describe('Login con Google y correos transaccionales (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let identidadDeGoogle: IdentidadFederada;
  const enviados: MensajeDeCorreo[] = [];
  const ids: Record<string, string> = {};
  let tipoId: string;
  let doctorId: string;

  beforeAll(async () => {
    const transporte: TransporteDeCorreoPort = {
      configurado: true,
      enviar: jest.fn((mensaje: MensajeDeCorreo) => {
        enviados.push(mensaje);
        return Promise.resolve();
      }),
    };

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
      .overrideProvider(TRANSPORTE_DE_CORREO)
      .useValue(transporte)
      .overrideProvider(FacebookOAuthService)
      .useValue({
        habilitado: true,
        urlDeInicio: (estado: string) =>
          new URL(`https://www.facebook.com/?state=${estado}`),
        resolverIdentidad: jest.fn(async () => 'app-de-prueba:123'),
        perteneceAEstaAplicacion: (identidad: string) =>
          identidad === 'app-de-prueba:123',
      })
      .overrideGuard(GoogleCallbackGuard)
      .useValue({
        canActivate: (contexto: ExecutionContext) => {
          contexto.switchToHttp().getRequest<{ user?: unknown }>().user =
            identidadDeGoogle;
          return true;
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
    for (const [email, rol] of [
      [EMAIL_RECEPCION, RolUsuario.RECEPCIONISTA],
      [EMAIL_DOCTOR, RolUsuario.ODONTOLOGO],
    ] as const) {
      ids[email] = (
        await prisma.usuario.create({ data: { email, passwordHash, rol } })
      ).id;
    }
    const doctor = await prisma.doctor.create({
      data: {
        usuarioId: ids[EMAIL_DOCTOR],
        especialidad: 'ENDODONCIA',
        numeroColegiatura: 'GOO-1',
        nombrePublico: 'Dra. Ana Quiroga',
      },
    });
    doctorId = doctor.id;
    tipoId = (
      await prisma.tipoTratamiento.create({
        data: {
          doctorId,
          nombre: 'Endodoncia molar',
          precioBase: '600.00',
          duracionMinutos: 60,
        },
      })
    ).id;
    await prisma.horarioLaboral.createMany({
      data: DIAS.map((dia) => ({
        doctorId,
        diaSemana: dia,
        minutoInicio: 480,
        minutoFin: 1200,
      })),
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
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "transacciones_financieras" DISABLE TRIGGER USER',
    );
    try {
      const usuarios = await prisma.usuario.findMany({
        where: { email: { in: EMAILS } },
      });
      const idsUsuarios = usuarios.map((u) => u.id);
      if (idsUsuarios.length === 0) {
        return;
      }
      const pacientes = (
        await prisma.paciente.findMany({
          where: { usuarioId: { in: idsUsuarios } },
        })
      ).map((p) => p.id);
      const doctores = (
        await prisma.doctor.findMany({
          where: { usuarioId: { in: idsUsuarios } },
        })
      ).map((d) => d.id);

      await prisma.transaccionFinanciera.deleteMany({
        where: { pacienteId: { in: pacientes } },
      });
      await prisma.solicitudReprogramacion.deleteMany({
        where: { cita: { pacienteId: { in: pacientes } } },
      });
      // Las notificaciones se van con sus citas (ON DELETE CASCADE).
      await prisma.cita.updateMany({
        where: { pacienteId: { in: pacientes } },
        data: { citaOrigenId: null },
      });
      await prisma.cita.deleteMany({
        where: { pacienteId: { in: pacientes } },
      });
      await prisma.claveIdempotencia.deleteMany({
        where: { usuarioId: { in: idsUsuarios } },
      });
      await prisma.horarioLaboral.deleteMany({
        where: { doctorId: { in: doctores } },
      });
      await prisma.tipoTratamiento.deleteMany({
        where: { doctorId: { in: doctores } },
      });
      await prisma.paciente.deleteMany({ where: { id: { in: pacientes } } });
      await prisma.doctor.deleteMany({ where: { id: { in: doctores } } });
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
    } finally {
      await prisma.$executeRawUnsafe(
        'ALTER TABLE "transacciones_financieras" ENABLE TRIGGER USER',
      );
    }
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
        request(app.getHttpServer()).get(ruta).set('Cookie', cookies),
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

  /** La sesion que dejo la vuelta de Google, mas un CSRF para escribir. */
  async function sesionDeGoogle(): Promise<Sesion> {
    const vuelta = await request(app.getHttpServer())
      .get('/auth/google/callback?code=simulado&state=simulado')
      .expect(302);
    const csrfRes = await request(app.getHttpServer()).post('/auth/csrf');
    return {
      cookieSesion: leerCookie(cabecerasDe(vuelta), COOKIE_SESION) as string,
      csrf: leerCookie(cabecerasDe(csrfRes), COOKIE_CSRF) as string,
    };
  }

  const avisos = (tipo: string) =>
    prisma.notificacion.findMany({
      where: { tipo: tipo as never, destinatario: { email: { in: EMAILS } } },
      orderBy: { creadoEn: 'asc' },
    });

  // ------------------------------------------------------------------
  describe('Registro público de pacientes', () => {
    async function solicitarCodigo(
      agente: ReturnType<typeof request.agent>,
      email: string,
      facebook = false,
    ) {
      const respuesta = await agente.post('/auth/csrf').expect(200);
      const csrf = leerCookie(cabecerasDe(respuesta), COOKIE_CSRF)!;
      await agente
        .post('/auth/registro/codigo')
        .set('x-csrf-token', csrf)
        .send({ email, facebook })
        .expect(204);
      const mensaje = [...enviados]
        .reverse()
        .find((correo) => correo.para === email);
      const codigo = mensaje?.texto.match(/\b\d{10}\b/u)?.[0];
      expect(codigo).toBeDefined();
      return { csrf, codigo: codigo! };
    }

    it('crea una cuenta con correo y contraseña solo tras verificar el código', async () => {
      const agente = request.agent(app.getHttpServer());
      const { csrf, codigo } = await solicitarCodigo(agente, EMAIL_REGISTRO);
      const incorrecto = codigo === '0000000000' ? '1111111111' : '0000000000';
      await agente
        .post('/auth/registro/confirmar')
        .set('x-csrf-token', csrf)
        .send({ codigo: incorrecto, password: PASSWORD })
        .expect(400);
      expect(
        await prisma.usuario.findUnique({ where: { email: EMAIL_REGISTRO } }),
      ).toBeNull();

      await agente
        .post('/auth/registro/confirmar')
        .set('x-csrf-token', csrf)
        .send({ codigo, password: PASSWORD })
        .expect(201, { destino: '/portal-paciente' });
      const usuario = await prisma.usuario.findUniqueOrThrow({
        where: { email: EMAIL_REGISTRO },
      });
      expect(usuario.rol).toBe('PACIENTE');
      expect(usuario.identidadFacebook).toBeNull();
      await agente.get('/perfil').expect(200);
      const otroAgente = request.agent(app.getHttpServer());
      const cookies = await otroAgente.post('/auth/csrf').expect(200);
      await otroAgente
        .post('/auth/login')
        .set('x-csrf-token', leerCookie(cabecerasDe(cookies), COOKIE_CSRF)!)
        .send({ email: EMAIL_REGISTRO, password: PASSWORD })
        .expect(200);
    });

    it('rechaza un correo ya registrado y conserva la cuenta del personal', async () => {
      const agente = request.agent(app.getHttpServer());
      const { csrf, codigo } = await solicitarCodigo(agente, EMAIL_RECEPCION);
      await agente
        .post('/auth/registro/confirmar')
        .set('x-csrf-token', csrf)
        .send({ codigo, password: PASSWORD })
        .expect(409);
      await agente.get('/perfil').expect(401);
      expect(
        await prisma.usuario.findUnique({ where: { email: EMAIL_RECEPCION } }),
      ).toMatchObject({
        id: ids[EMAIL_RECEPCION],
        rol: 'RECEPCIONISTA',
        identidadFacebook: null,
      });
    });

    it('protege la vuelta de Facebook y permite volver a entrar con la identidad vinculada', async () => {
      await request(app.getHttpServer())
        .get('/auth/facebook/callback?code=prueba&state=falso')
        .expect(302)
        .expect('Location', '/login?facebook=error');
      async function volverDeFacebook(
        agente: ReturnType<typeof request.agent>,
        destino: string,
      ) {
        const inicio = await agente.get('/auth/facebook').expect(302);
        const estado = new URL(
          String(inicio.headers.location),
        ).searchParams.get('state');
        expect(estado).toMatch(/^[a-f0-9]{64}$/u);
        await agente
          .get('/auth/facebook/callback')
          .query({ state: estado, code: 'prueba' })
          .expect(302)
          .expect('Location', destino);
      }

      const agente = request.agent(app.getHttpServer());
      await volverDeFacebook(agente, '/crear-cuenta?facebook=continuar');
      await agente.get('/auth/registro/estado').expect(200, {
        correo: true,
        facebook: true,
        facebookPendiente: true,
      });
      const { csrf, codigo } = await solicitarCodigo(
        agente,
        EMAIL_FACEBOOK,
        true,
      );
      await agente
        .post('/auth/registro/confirmar')
        .set('x-csrf-token', csrf)
        .send({ codigo })
        .expect(201, { destino: '/portal-paciente' });
      const usuario = await prisma.usuario.findUniqueOrThrow({
        where: { email: EMAIL_FACEBOOK },
      });
      expect(usuario).toMatchObject({
        identidadFacebook: 'app-de-prueba:123',
        rol: 'PACIENTE',
      });

      const otraSesion = request.agent(app.getHttpServer());
      await volverDeFacebook(otraSesion, '/portal-paciente');
      await otraSesion.get('/perfil').expect(200);
      expect(
        await prisma.sesion.count({
          where: { usuarioId: usuario.id, metodo: 'FACEBOOK' },
        }),
      ).toBe(2);
    });
  });

  describe('1. Google sin configurar (el entorno de pruebas no tiene las variables)', () => {
    it('GET /auth/google devuelve al login con un aviso, no un JSON de error', async () => {
      const res = await request(app.getHttpServer())
        .get('/auth/google')
        .expect(302);

      expect(res.headers.location).toBe('/login?error=google-no-configurado');
    });

    it('GET /auth/google/estado dice que no esta habilitado (sin sesion)', async () => {
      const res = await request(app.getHttpServer())
        .get('/auth/google/estado')
        .expect(200);

      expect(res.body).toEqual({ habilitado: false });
    });

    it('POST /auth/google (el flujo GIS anterior) ya no existe', async () => {
      await request(app.getHttpServer()).post('/auth/google').expect(404);
    });
  });

  // ------------------------------------------------------------------
  describe('2. Vuelta de Google: vinculacion y alta de pacientes', () => {
    it('un correo NO verificado vuelve al login y no crea cuenta', async () => {
      identidadDeGoogle = {
        subject: 'google-paciente-prueba',
        email: EMAIL_GOOGLE,
        emailVerificado: false,
        nombre: 'Lucia Perez',
      };

      const res = await request(app.getHttpServer())
        .get('/auth/google/callback?code=x&state=x')
        .expect(302);

      expect(res.headers.location).toBe(
        '/login?error=google-correo-no-verificado',
      );
      expect(cabecerasDe(res).some((c) => c.startsWith(COOKIE_SESION))).toBe(
        false,
      );
      expect(
        await prisma.usuario.count({ where: { email: EMAIL_GOOGLE } }),
      ).toBe(0);
    });

    it('Google nuevo entrega solo una credencial temporal y consume el alta una vez', async () => {
      identidadDeGoogle = {
        subject: 'google-paciente-prueba',
        email: EMAIL_GOOGLE.toUpperCase(),
        emailVerificado: true,
        nombre: 'Lucia',
      };
      const vuelta = await request(app.getHttpServer()).get('/auth/google/callback').expect(302);
      expect(vuelta.headers.location).toBe('/completar-perfil');
      const cookies = cabecerasDe(vuelta);
      const temporal = leerCookie(cookies, 'duodent_alta_google') as string;
      expect(temporal).toBeDefined();
      expect(leerCookie(cookies, COOKIE_SESION)).toBeUndefined();
      expect(await prisma.usuario.count({ where: { email: EMAIL_GOOGLE } })).toBe(0);

      await request(app.getHttpServer()).get('/citas').set('Authorization', `Bearer ${temporal}`).expect(401);
      await request(app.getHttpServer()).get('/auth/complete-profile')
        .set('Cookie', `duodent_alta_google=${temporal}`).expect(200, { nombreSugerido: 'Lucia' });
      const csrfRes = await request(app.getHttpServer()).post('/auth/csrf');
      const csrf = leerCookie(cabecerasDe(csrfRes), COOKIE_CSRF) as string;
      const completar = () => request(app.getHttpServer()).post('/auth/complete-profile')
        .set('Cookie', [`${COOKIE_CSRF}=${csrf}`, `duodent_alta_google=${temporal}`])
        .set('x-csrf-token', csrf)
        .send({ nombres: 'Lucia', apellidos: 'Perez', fechaNacimiento: '1992-04-10', celular: '70012345' });
      const respuestas = await Promise.all([completar(), completar()]);
      expect(respuestas.map(({ status }) => status).sort()).toEqual([200, 401]);
      const cuenta = await prisma.usuario.findUniqueOrThrow({
        where: { email: EMAIL_GOOGLE },
        include: { paciente: true },
      });
      expect(cuenta).toMatchObject({
        rol: 'PACIENTE', googleSubject: 'google-paciente-prueba',
        paciente: { nombreCompleto: 'Lucia Perez' },
      });
    });

    it('el mismo correo con otro subject no toma control de la cuenta', async () => {
      identidadDeGoogle = { ...identidadDeGoogle, subject: 'google-ajeno' };
      const vuelta = await request(app.getHttpServer()).get('/auth/google/callback').expect(302);
      expect(vuelta.headers.location).toBe('/login?error=google-vinculacion');
      expect(leerCookie(cabecerasDe(vuelta), COOKIE_SESION)).toBeUndefined();
      identidadDeGoogle = { ...identidadDeGoogle, subject: 'google-paciente-prueba' };
    });

    it('con ficha, la vuelta de Google lleva al inicio', async () => {
      const res = await request(app.getHttpServer())
        .get('/auth/google/callback?code=x&state=x')
        .expect(302);

      expect(res.headers.location).toBe('/inicio');
    });

    /*
      EL PERSONAL NO ENTRA POR GOOGLE: 403 (2026-10-12). Google no pasa por el
      segundo factor, asi que aceptarlo seria una puerta trasera al MFA. Es un
      403 de verdad, no un 302: el cuerpo es una pagina minima que devuelve al
      login con el aviso, porque esto es una navegacion del navegador.
    */
    /*
      PACIENTE CON MFA: Google es solo el primer factor (2026-10-12). La vuelta
      no abre sesion: deja la cookie intermedia y lleva al paso del codigo.
    */
    it('un paciente con MFA activo vuelve al login a poner su codigo, sin sesion', async () => {
      identidadDeGoogle = { subject: 'google-paciente-prueba', email: EMAIL_GOOGLE, emailVerificado: true, nombre: 'Lucia Perez' };
      const cuenta = await prisma.usuario.update({
        where: { email: EMAIL_GOOGLE },
        data: { mfaActivo: true, mfaSecret: 'secreto-cifrado-de-prueba' },
      });

      try {
        const res = await request(app.getHttpServer())
          .get('/auth/google/callback?code=x&state=x')
          .expect(302);

        expect(res.headers.location).toBe('/login?paso=mfa');
        const cookies = cabecerasDe(res);
        expect(cookies.some((c) => c.startsWith('duodent_session='))).toBe(
          false,
        );
        expect(cookies.find((c) => c.startsWith('duodent_mfa='))).toMatch(
          /Path=\/auth\/mfa/,
        );
      } finally {
        await prisma.usuario.update({
          where: { id: cuenta.id },
          data: { mfaActivo: false, mfaSecret: null },
        });
      }
    });

    it('una cuenta del PERSONAL recibe 403: sin cookies, sin sesion, auditado', async () => {
      identidadDeGoogle = {
        subject: 'google-recepcion-prueba',
        email: EMAIL_RECEPCION,
        emailVerificado: true,
        nombre: 'Recepcion',
      };
      const cuenta = await prisma.usuario.findUniqueOrThrow({
        where: { email: EMAIL_RECEPCION },
      });
      const sesionesAntes = await prisma.sesion.count({
        where: { usuarioId: cuenta.id },
      });

      const res = await request(app.getHttpServer())
        .get('/auth/google/callback?code=x&state=x')
        .expect(403);

      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.text).toContain('/login?error=google-solo-pacientes');
      const cookies = (res.headers['set-cookie'] ?? []) as unknown as string[];
      expect(cookies.some((c) => c.startsWith('duodent_session='))).toBe(false);
      expect(cookies.some((c) => c.startsWith('duodent_refresh='))).toBe(false);

      // Ni sesion abierta ni cambio de rol: el rechazo no toca la cuenta.
      expect(
        await prisma.sesion.count({ where: { usuarioId: cuenta.id } }),
      ).toBe(sesionesAntes);
      const despues = await prisma.usuario.findUniqueOrThrow({
        where: { id: cuenta.id },
      });
      expect(despues.rol).toBe(RolUsuario.RECEPCIONISTA);

      await app.get<AuditoriaPort>(AUDITORIA_PORT).vaciarPendientes();
      const denegado = await prisma.auditoriaLog.findFirst({
        where: { accion: 'ACCESO_DENEGADO', recursoAfectado: 'auth/google' },
        orderBy: { ocurridoEn: 'desc' },
      });
      expect(denegado?.metadata).toEqual({
        via: 'GOOGLE',
        motivo: 'solo-pacientes',
      });
    });

    it('recepcion no puede usar POST /pacientes/mi-ficha (solo PACIENTE)', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await como(recepcion)
        .post('/pacientes/mi-ficha')
        .send({ nombreCompleto: 'X Y', fechaNacimiento: '1990-01-01' })
        .expect(403);
    });
  });

  // ------------------------------------------------------------------
  describe('3. Correos por evento (envio mockeado)', () => {
    let citaId: string;
    let citaNuevaId: string;

    beforeAll(() => {
      identidadDeGoogle = {
        subject: 'google-paciente-prueba',
        email: EMAIL_GOOGLE,
        emailVerificado: true,
        nombre: 'Lucia Perez',
      };
    });

    it('reserva del paciente -> «Cita Reservada - Pago Pendiente» al paciente', async () => {
      const paciente = await sesionDeGoogle();
      const inicio = diaFuturo(5);

      const res = await como(paciente)
        .post('/citas')
        .send({
          doctorId,
          tipoTratamientoId: tipoId,
          fechaHoraInicio: inicio.toISOString(),
          fechaHoraFin: new Date(inicio.getTime() + 60 * 60_000).toISOString(),
        })
        .expect(201);
      citaId = res.body.id as string;

      const [aviso] = await avisos('RESERVA_REGISTRADA');
      expect(aviso).toMatchObject({
        citaId,
        emailDestino: EMAIL_GOOGLE,
        estado: 'PENDIENTE',
      });
    });

    it('recepcion confirma el pago -> «Cita Confirmada» al paciente', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await como(recepcion)
        .patch(`/citas/${citaId}/confirmacion-de-pago`)
        .set('Idempotency-Key', randomUUID())
        .expect(200);

      const [aviso] = await avisos('PAGO_CONFIRMADO');
      expect(aviso).toMatchObject({ citaId, emailDestino: EMAIL_GOOGLE });
    });

    it('el paciente pide reprogramar -> aviso al ODONTOLOGO titular', async () => {
      const paciente = await sesionDeGoogle();

      await como(paciente)
        .post(`/citas/${citaId}/reprogramaciones`)
        .send({ motivo: 'Viaje de trabajo' })
        .expect(201);

      const [aviso] = await avisos('REPROGRAMACION_SOLICITADA');
      expect(aviso).toMatchObject({ citaId, emailDestino: EMAIL_DOCTOR });
    });

    it('se aprueba la reprogramacion -> «Su cita fue reprogramada» con la cita NUEVA', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      const solicitud = await prisma.solicitudReprogramacion.findFirstOrThrow({
        where: { citaId, estado: 'PENDIENTE' },
      });

      await como(recepcion)
        .patch(`/reprogramaciones/${solicitud.id}/resolucion`)
        .send({
          decision: 'APROBADA',
          fechaHoraInicio: diaFuturo(7).toISOString(),
        })
        .expect(200);

      const resuelta = await prisma.solicitudReprogramacion.findUniqueOrThrow({
        where: { id: solicitud.id },
      });
      citaNuevaId = resuelta.citaNuevaId as string;
      const [aviso] = await avisos('REPROGRAMACION_APLICADA');
      expect(aviso).toMatchObject({
        citaId: citaNuevaId,
        emailDestino: EMAIL_GOOGLE,
      });
    });

    it('el despachador envia los cuatro por el transporte (mock) y los marca ENVIADA', async () => {
      enviados.length = 0;

      await app.get(DespachadorDeCorreos).procesarPendientes();

      const asuntos = enviados.map((m) => `${m.para} | ${m.asunto}`).sort();
      expect(asuntos).toEqual(
        [
          `${EMAIL_DOCTOR} | Solicitud de reprogramacion de una cita`,
          `${EMAIL_GOOGLE} | Cita Confirmada`,
          `${EMAIL_GOOGLE} | Cita Reservada - Pago Pendiente`,
          `${EMAIL_GOOGLE} | Su cita fue reprogramada`,
        ].sort(),
      );
      const reserva = enviados.find((m) =>
        m.asunto.startsWith('Cita Reservada'),
      );
      expect(reserva?.texto).toContain('Tratamiento: Endodoncia molar');
      expect(reserva?.texto).toContain('Adelanto a pagar: Bs 180,00');
      expect(reserva?.texto).toContain('Profesional: Dra. Ana Quiroga');

      const pendientes = await prisma.notificacion.count({
        where: { destinatario: { email: { in: EMAILS } }, estado: 'PENDIENTE' },
      });
      expect(pendientes).toBe(0);
    });
  });
});
