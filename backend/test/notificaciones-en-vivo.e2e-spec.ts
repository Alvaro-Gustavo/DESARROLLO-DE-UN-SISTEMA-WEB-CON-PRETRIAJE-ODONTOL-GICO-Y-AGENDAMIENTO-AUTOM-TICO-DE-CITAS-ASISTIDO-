import { INestApplication, ValidationPipe } from '@nestjs/common';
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
import { PARAMETROS_ARGON2ID } from '../src/modules/auth/infrastructure/services/argon2-password-hasher.adapter';
import { FechaLocal } from '../src/modules/disponibilidad/domain/value-objects/fecha-local.vo';
import { DespachadorDeCorreos } from '../src/modules/notificaciones/application/despachador-de-correos.service';
import {
  MensajeDeCorreo,
  TRANSPORTE_DE_CORREO,
  TransporteDeCorreoPort,
} from '../src/modules/notificaciones/domain/ports/transporte-de-correo.port';
import { RecordatoriosCronService } from '../src/modules/notificaciones/infrastructure/scheduling/recordatorios-cron.service';

/**
 * Pruebas E2E de la campanita (SSE) y del cron de recordatorios.
 *
 * EL STREAM SE LEE DE VERDAD: la aplicacion escucha en un puerto efimero y cada
 * prueba abre `GET /notificaciones/stream` con `fetch`, igual que lo haria el
 * `EventSource` del navegador, y va leyendo los bloques `event:/data:` a medida
 * que llegan. supertest no sirve aqui: espera a que la respuesta termine, y un
 * stream SSE no termina.
 *
 * LO UNICO SIMULADO es el envio del correo: `TRANSPORTE_DE_CORREO` es un mock.
 * La cola, el cron, el despachador y los casos de uso corren contra la base.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_RECEPCION = 'e2e.sse.recepcion@duodent.test';
const EMAIL_DOCTOR = 'e2e.sse.doctor@duodent.test';
const EMAIL_LUCIA = 'e2e.sse.lucia@duodent.test';
const EMAIL_PEDRO = 'e2e.sse.pedro@duodent.test';
const EMAILS = [EMAIL_RECEPCION, EMAIL_DOCTOR, EMAIL_LUCIA, EMAIL_PEDRO];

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

/** Un evento SSE ya troceado. */
interface EventoSse {
  readonly event: string;
  readonly data: string;
  readonly id?: string;
  readonly retry?: string;
}

const trocear = (bloque: string): EventoSse => {
  const campos: Record<string, string> = {};
  for (const linea of bloque.split('\n')) {
    const dosPuntos = linea.indexOf(':');
    if (dosPuntos > 0) {
      const clave = linea.slice(0, dosPuntos);
      const valor = linea.slice(dosPuntos + 1).replace(/^ /u, '');
      campos[clave] = clave in campos ? `${campos[clave]}\n${valor}` : valor;
    }
  }
  return {
    event: campos.event ?? 'message',
    data: campos.data ?? '',
    id: campos.id,
    retry: campos.retry,
  };
};

describe('Campanita SSE y recordatorios (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let base: string;
  const enviados: MensajeDeCorreo[] = [];
  const ids: Record<string, string> = {};
  const pacientes: Record<string, string> = {};
  let tipoId: string;
  let doctorId: string;
  const abiertos: AbortController[] = [];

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
    // Puerto efimero: el stream se lee con fetch, como un navegador.
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();

    prisma = new PrismaClient();
    await prisma.$connect();
    await limpiar();

    const passwordHash = await argon2.hash(PASSWORD, PARAMETROS_ARGON2ID);
    for (const [email, rol] of [
      [EMAIL_RECEPCION, RolUsuario.RECEPCIONISTA],
      [EMAIL_DOCTOR, RolUsuario.ODONTOLOGO],
      [EMAIL_LUCIA, RolUsuario.PACIENTE],
      [EMAIL_PEDRO, RolUsuario.PACIENTE],
    ] as const) {
      ids[email] = (
        await prisma.usuario.create({ data: { email, passwordHash, rol } })
      ).id;
    }
    for (const [email, nombre] of [
      [EMAIL_LUCIA, 'Lucia Perez'],
      [EMAIL_PEDRO, 'Pedro Rojas'],
    ] as const) {
      pacientes[email] = (
        await prisma.paciente.create({
          data: {
            usuarioId: ids[email],
            responsableUsuarioId: ids[email],
            nombreCompleto: nombre,
            fechaNacimiento: new Date('1990-05-10'),
          },
        })
      ).id;
    }
    doctorId = (
      await prisma.doctor.create({
        data: {
          usuarioId: ids[EMAIL_DOCTOR],
          especialidad: 'ENDODONCIA',
          numeroColegiatura: 'SSE-1',
          nombrePublico: 'Dra. Ana Quiroga',
        },
      })
    ).id;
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
    for (const control of abiertos) {
      control.abort();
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
      const idsPacientes = (
        await prisma.paciente.findMany({
          where: { responsableUsuarioId: { in: idsUsuarios } },
        })
      ).map((p) => p.id);
      const doctores = (
        await prisma.doctor.findMany({
          where: { usuarioId: { in: idsUsuarios } },
        })
      ).map((d) => d.id);

      await prisma.transaccionFinanciera.deleteMany({
        where: { pacienteId: { in: idsPacientes } },
      });
      await prisma.solicitudReprogramacion.deleteMany({
        where: { cita: { pacienteId: { in: idsPacientes } } },
      });
      // Las notificaciones se van con sus citas (ON DELETE CASCADE).
      await prisma.cita.updateMany({
        where: { pacienteId: { in: idsPacientes } },
        data: { citaOrigenId: null },
      });
      await prisma.cita.deleteMany({
        where: { pacienteId: { in: idsPacientes } },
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
      await prisma.paciente.deleteMany({ where: { id: { in: idsPacientes } } });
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

  /**
   * Abre el stream como lo abriria el navegador y lo va leyendo en segundo
   * plano. `esperar` devuelve el primer evento que cumpla la condicion.
   */
  async function abrirStream(cabeceras: Record<string, string> = {}) {
    const control = new AbortController();
    abiertos.push(control);
    const respuesta = await fetch(`${base}/notificaciones/stream`, {
      headers: { Accept: 'text/event-stream', ...cabeceras },
      signal: control.signal,
    });
    const eventos: EventoSse[] = [];

    if (respuesta.ok && respuesta.body !== null) {
      const lector = respuesta.body.getReader();
      const decodificador = new TextDecoder();
      let pendiente = '';
      void (async () => {
        try {
          for (;;) {
            const { done, value } = await lector.read();
            if (done) {
              return;
            }
            pendiente += decodificador.decode(value, { stream: true });
            let corte = pendiente.indexOf('\n\n');
            while (corte >= 0) {
              eventos.push(trocear(pendiente.slice(0, corte)));
              pendiente = pendiente.slice(corte + 2);
              corte = pendiente.indexOf('\n\n');
            }
          }
        } catch {
          // Abortado al cerrar: es el final esperado.
        }
      })();
    }

    const esperar = async (
      condicion: (e: EventoSse) => boolean,
      plazoMs = 5_000,
    ): Promise<EventoSse> => {
      const limite = Date.now() + plazoMs;
      while (Date.now() < limite) {
        const hallado = eventos.find(condicion);
        if (hallado !== undefined) {
          return hallado;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(
        `Sin evento esperado en ${plazoMs} ms. Recibidos: ${JSON.stringify(eventos)}`,
      );
    };

    return { respuesta, eventos, esperar, cerrar: () => control.abort() };
  }

  const conSesion = (s: Sesion) => ({
    Cookie: `${COOKIE_SESION}=${s.cookieSesion}`,
  });
  const avisosDe = (eventos: EventoSse[]) =>
    eventos
      .filter((e) => e.event === 'aviso')
      .map((e) => JSON.parse(e.data) as { titulo: string; citaId: string });

  // ------------------------------------------------------------------
  describe('1. GET /notificaciones/stream: autenticacion y formato', () => {
    it('sin token responde 401 en JSON y no abre ningun stream', async () => {
      const { respuesta } = await abrirStream();

      expect(respuesta.status).toBe(401);
      expect(respuesta.headers.get('content-type')).toContain('application/json');
    });

    it('con un token falso responde 401', async () => {
      const { respuesta } = await abrirStream({
        Cookie: `${COOKIE_SESION}=no-es-un-jwt`,
      });

      expect(respuesta.status).toBe(401);
    });

    // Desde 2026-10-12 todo rol autenticado tiene campanita (su propia bandeja).
    it('un ODONTOLOGO tambien tiene campanita', async () => {
      const doctor = await sesionDe(EMAIL_DOCTOR);

      const stream = await abrirStream(conSesion(doctor));

      expect(stream.respuesta.status).toBe(200);
      stream.cerrar();
    });

    it('un paciente recibe un stream text/event-stream valido que abre con `conectado`', async () => {
      const lucia = await sesionDe(EMAIL_LUCIA);

      const stream = await abrirStream(conSesion(lucia));

      expect(stream.respuesta.status).toBe(200);
      expect(stream.respuesta.headers.get('content-type')).toContain(
        'text/event-stream',
      );
      expect(stream.respuesta.headers.get('cache-control')).toContain('no-cache');
      const conectado = await stream.esperar((e) => e.event === 'conectado');
      expect(conectado.retry).toBe('10000');
      stream.cerrar();
    });

    it('recepcion tambien puede abrirlo (Bearer, para clientes que no son navegador)', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const stream = await abrirStream({
        Authorization: `Bearer ${recepcion.cookieSesion}`,
      });

      expect(stream.respuesta.status).toBe(200);
      await stream.esperar((e) => e.event === 'conectado');
      stream.cerrar();
    });
  });

  // ------------------------------------------------------------------
  describe('2. Avisos en vivo: cada uno llega SOLO a su destinatario', () => {
    let citaId: string;

    it('el paciente reserva -> recepcion recibe «Nueva reserva pendiente de pago»', async () => {
      const recepcion = await abrirStream(conSesion(await sesionDe(EMAIL_RECEPCION)));
      const pedro = await abrirStream(conSesion(await sesionDe(EMAIL_PEDRO)));
      await recepcion.esperar((e) => e.event === 'conectado');
      await pedro.esperar((e) => e.event === 'conectado');
      const lucia = await sesionDe(EMAIL_LUCIA);
      const inicio = diaFuturo(5);

      const res = await como(lucia)
        .post('/citas')
        .send({
          doctorId,
          tipoTratamientoId: tipoId,
          fechaHoraInicio: inicio.toISOString(),
          fechaHoraFin: new Date(inicio.getTime() + 60 * 60_000).toISOString(),
        })
        .expect(201);
      citaId = res.body.id as string;

      const aviso = await recepcion.esperar((e) => e.event === 'aviso');
      expect(JSON.parse(aviso.data)).toMatchObject({
        tipo: 'RESERVA_REGISTRADA',
        titulo: 'Nueva reserva pendiente de pago',
        citaId,
      });
      expect(JSON.parse(aviso.data).mensaje).toContain('Lucia Perez');
      expect(aviso.id).toMatch(/^[0-9a-f-]{36}$/u);
      // Otro paciente conectado no ve la reserva de Lucia.
      expect(avisosDe(pedro.eventos)).toEqual([]);
      recepcion.cerrar();
      pedro.cerrar();
    });

    it('recepcion confirma el pago -> el paciente recibe «Pago verificado»', async () => {
      const lucia = await abrirStream(conSesion(await sesionDe(EMAIL_LUCIA)));
      const pedro = await abrirStream(conSesion(await sesionDe(EMAIL_PEDRO)));
      await lucia.esperar((e) => e.event === 'conectado');
      await pedro.esperar((e) => e.event === 'conectado');

      await como(await sesionDe(EMAIL_RECEPCION))
        .patch(`/citas/${citaId}/confirmacion-de-pago`)
        .set('Idempotency-Key', randomUUID())
        .expect(200);

      const aviso = await lucia.esperar((e) => e.event === 'aviso');
      expect(JSON.parse(aviso.data)).toMatchObject({
        tipo: 'PAGO_CONFIRMADO',
        titulo: 'Pago verificado: su cita está asegurada',
        citaId,
      });
      expect(avisosDe(pedro.eventos)).toEqual([]);
      lucia.cerrar();
      pedro.cerrar();
    });

    it('se aprueba la reprogramacion -> el paciente recibe «Su cambio de horario fue aprobado»', async () => {
      await como(await sesionDe(EMAIL_LUCIA))
        .post(`/citas/${citaId}/reprogramaciones`)
        .send({ motivo: 'Viaje de trabajo' })
        .expect(201);
      const solicitud = await prisma.solicitudReprogramacion.findFirstOrThrow({
        where: { citaId, estado: 'PENDIENTE' },
      });
      const lucia = await abrirStream(conSesion(await sesionDe(EMAIL_LUCIA)));
      await lucia.esperar((e) => e.event === 'conectado');

      await como(await sesionDe(EMAIL_RECEPCION))
        .patch(`/reprogramaciones/${solicitud.id}/resolucion`)
        .send({
          decision: 'APROBADA',
          fechaHoraInicio: diaFuturo(7).toISOString(),
        })
        .expect(200);

      const resuelta = await prisma.solicitudReprogramacion.findUniqueOrThrow({
        where: { id: solicitud.id },
      });
      const aviso = await lucia.esperar((e) => e.event === 'aviso');
      expect(JSON.parse(aviso.data)).toMatchObject({
        tipo: 'REPROGRAMACION_APLICADA',
        titulo: 'Su cambio de horario fue aprobado',
        citaId: resuelta.citaNuevaId,
      });
      lucia.cerrar();
    });
  });

  // ------------------------------------------------------------------
  /*
    LA BANDEJA PERSISTENTE (2026-10-12). Antes un aviso solo existia mientras
    alguien tenia la pantalla abierta. Aqui nadie esta conectado al stream: los
    avisos tienen que estar igual en GET /notificaciones.
  */
  describe('4. Bandeja persistente: los avisos esperan aunque nadie estuviera conectado', () => {
    const bandejaDe = async (email: string) => {
      const sesion = await sesionDe(email);
      const res = await request(app.getHttpServer())
        .get('/notificaciones')
        .set('Cookie', `${COOKIE_SESION}=${sesion.cookieSesion}`)
        .expect(200);
      return {
        sesion,
        cuerpo: res.body as {
          avisos: { tipo: string; titulo: string; citaId: string; leido: boolean }[];
          noLeidos: number;
        },
      };
    };

    it('la reserva de la seccion 2 quedo en la bandeja de recepcion y del paciente', async () => {
      const { cuerpo: recepcion } = await bandejaDe(EMAIL_RECEPCION);
      const { cuerpo: lucia } = await bandejaDe(EMAIL_LUCIA);

      expect(recepcion.avisos.map((a) => a.tipo)).toContain('RESERVA_REGISTRADA');
      expect(lucia.avisos.map((a) => a.tipo)).toEqual(
        expect.arrayContaining(['RESERVA_REGISTRADA', 'PAGO_CONFIRMADO', 'REPROGRAMACION_APLICADA']),
      );
      expect(recepcion.noLeidos).toBeGreaterThan(0);
    });

    it('el odontologo confirma la cita -> avisos al paciente y a recepcion, «por el odontólogo»', async () => {
      const cita = await prisma.cita.findFirstOrThrow({
        where: { paciente: { responsable: { email: EMAIL_LUCIA } }, estado: 'AGENDADA' },
        orderBy: { creadoEn: 'desc' },
      });

      await como(await sesionDe(EMAIL_DOCTOR))
        .patch(`/citas/${cita.id}/estado`)
        .send({ estado: 'CONFIRMADA' })
        .expect(200);

      const { cuerpo: lucia } = await bandejaDe(EMAIL_LUCIA);
      const { cuerpo: recepcion } = await bandejaDe(EMAIL_RECEPCION);

      expect(lucia.avisos[0]).toMatchObject({
        tipo: 'CITA_CONFIRMADA',
        titulo: 'Su cita fue confirmada por el odontólogo',
        citaId: cita.id,
      });
      expect(recepcion.avisos[0]).toMatchObject({ tipo: 'CITA_CONFIRMADA', citaId: cita.id });
      // Pedro, otro paciente, no ve nada de Lucia.
      const { cuerpo: pedro } = await bandejaDe(EMAIL_PEDRO);
      expect(pedro.avisos.filter((a) => a.citaId === cita.id)).toEqual([]);
    });

    it('marcar todo como leido deja el contador en cero', async () => {
      const { sesion } = await bandejaDe(EMAIL_LUCIA);

      await como(sesion).post('/notificaciones/leidas').expect(200);

      const { cuerpo } = await bandejaDe(EMAIL_LUCIA);
      expect(cuerpo.noLeidos).toBe(0);
      expect(cuerpo.avisos.every((a) => a.leido)).toBe(true);
    });

    it('el paciente avisa «ya pague» -> recepcion lo ve; otro paciente recibe 404', async () => {
      const lucia = await sesionDe(EMAIL_LUCIA);
      const inicio = diaFuturo(9);
      const reserva = await como(lucia)
        .post('/citas')
        .send({
          doctorId,
          tipoTratamientoId: tipoId,
          fechaHoraInicio: inicio.toISOString(),
          fechaHoraFin: new Date(inicio.getTime() + 60 * 60_000).toISOString(),
        })
        .expect(201);
      const citaId = reserva.body.id as string;

      await como(await sesionDe(EMAIL_PEDRO)).post(`/citas/${citaId}/aviso-de-pago`).expect(404);
      await como(lucia).post(`/citas/${citaId}/aviso-de-pago`).expect(204);

      const { cuerpo: recepcion } = await bandejaDe(EMAIL_RECEPCION);
      expect(recepcion.avisos[0]).toMatchObject({
        tipo: 'PAGO_DECLARADO',
        titulo: 'El paciente indica que ya pagó el adelanto',
        citaId,
      });
      // La reserva sigue pendiente: avisar no es confirmar.
      expect((await prisma.cita.findUniqueOrThrow({ where: { id: citaId } })).estado).toBe(
        'RESERVADA',
      );
    });

    it('avisar el pago de una cita ya confirmada es 409', async () => {
      const cita = await prisma.cita.findFirstOrThrow({
        where: { paciente: { responsable: { email: EMAIL_LUCIA } }, estado: 'CONFIRMADA' },
      });

      await como(await sesionDe(EMAIL_LUCIA)).post(`/citas/${cita.id}/aviso-de-pago`).expect(409);
    });
  });

  // ------------------------------------------------------------------
  describe('3. Cron de recordatorios: encola en la cola y el despachador envia (mock)', () => {
    const citasDe: Record<string, string> = {};

    beforeAll(async () => {
      // «Manana» en La Paz, a la hora local indicada.
      const manana = FechaLocal.delInstante(new Date()).sumarDias(1).inicioDelDia();
      const pasado = FechaLocal.delInstante(new Date()).sumarDias(2).inicioDelDia();
      const a = (dia: Date, horaLocal: number) =>
        new Date(dia.getTime() + horaLocal * 3_600_000);

      const sembrar = async (
        clave: string,
        inicio: Date,
        estado: 'AGENDADA' | 'CONFIRMADA' | 'RESERVADA',
      ) => {
        citasDe[clave] = (
          await prisma.cita.create({
            data: {
              pacienteId: pacientes[EMAIL_PEDRO],
              doctorId,
              tipoTratamientoId: tipoId,
              fechaHoraInicio: inicio,
              fechaHoraFin: new Date(inicio.getTime() + 60 * 60_000),
              estado,
              creadoPor: ids[EMAIL_RECEPCION],
              reservaExpiraEn:
                estado === 'RESERVADA' ? new Date(inicio.getTime() - 3_600_000) : null,
            },
          })
        ).id;
      };

      await sembrar('agendada', a(manana, 9), 'AGENDADA');
      await sembrar('confirmada', a(manana, 11), 'CONFIRMADA');
      await sembrar('reservada', a(manana, 13), 'RESERVADA');
      await sembrar('seCancela', a(manana, 15), 'AGENDADA');
      await sembrar('pasadoManana', a(pasado, 9), 'AGENDADA');
    });

    const recordatorios = () =>
      prisma.notificacion.findMany({
        where: {
          tipo: 'RECORDATORIO_CITA',
          destinatario: { email: { in: EMAILS } },
        },
      });

    it('encola un RECORDATORIO_CITA por cada cita firme de manana, al responsable', async () => {
      await app.get(RecordatoriosCronService).encolarRecordatorios();

      const filas = await recordatorios();
      expect(filas.map((f) => f.citaId).sort()).toEqual(
        [citasDe.agendada, citasDe.confirmada, citasDe.seCancela].sort(),
      );
      for (const fila of filas) {
        expect(fila).toMatchObject({
          estado: 'PENDIENTE',
          emailDestino: EMAIL_PEDRO,
          destinatarioId: ids[EMAIL_PEDRO],
        });
      }
    });

    it('la reserva sin pagar y la cita de pasado manana NO reciben recordatorio', async () => {
      const citas = (await recordatorios()).map((f) => f.citaId);

      expect(citas).not.toContain(citasDe.reservada);
      expect(citas).not.toContain(citasDe.pasadoManana);
    });

    it('repetir la pasada no duplica nada (indice unico parcial)', async () => {
      await app.get(RecordatoriosCronService).encolarRecordatorios();
      await app.get(RecordatoriosCronService).encolarRecordatorios();

      expect(await recordatorios()).toHaveLength(3);
    });

    it('el despachador envia «Recordatorio de Cita Odontológica para mañana» por el transporte mock', async () => {
      // Cancelada despues de encolar y antes de salir: no se recuerda.
      await prisma.cita.update({
        where: { id: citasDe.seCancela },
        data: { estado: 'CANCELADA' },
      });
      // Los avisos de las secciones anteriores ya no interesan aqui.
      await prisma.notificacion.updateMany({
        where: {
          tipo: { not: 'RECORDATORIO_CITA' },
          destinatario: { email: { in: EMAILS } },
        },
        data: { estado: 'ENVIADA', enviadaEn: new Date() },
      });
      enviados.length = 0;

      await app.get(DespachadorDeCorreos).procesarPendientes();

      expect(enviados).toHaveLength(2);
      for (const mensaje of enviados) {
        expect(mensaje.para).toBe(EMAIL_PEDRO);
        expect(mensaje.asunto).toBe('Recordatorio de Cita Odontológica para mañana');
        expect(mensaje.texto).toContain('Hola, Pedro Rojas:');
        expect(mensaje.texto).toContain('Tratamiento: Endodoncia molar');
      }
      const porCita = new Map((await recordatorios()).map((f) => [f.citaId, f]));
      expect(porCita.get(citasDe.agendada)?.estado).toBe('ENVIADA');
      expect(porCita.get(citasDe.confirmada)?.estado).toBe('ENVIADA');
      expect(porCita.get(citasDe.seCancela)?.estado).toBe('FALLIDA');
    });
  });
});
