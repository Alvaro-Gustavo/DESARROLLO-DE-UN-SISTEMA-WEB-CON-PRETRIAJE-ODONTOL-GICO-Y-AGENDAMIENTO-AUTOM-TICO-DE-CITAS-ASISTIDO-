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
 * Pruebas E2E del estado de cuenta (`GET /pacientes/:id/estado-cuenta`) y de
 * los abonos (`POST /pagos`).
 *
 * LO QUE CERTIFICAN:
 *   1. El odontologo recibe 403 en las dos rutas (y tambien el paciente y el
 *      administrador: es de recepcion).
 *   2. Recepcion registra abonos parciales y el saldo baja con cada uno.
 *   3. NADA CLINICO SE TOCA NI SE VE: las filas de `fichas_clinicas` y
 *      `odontograma_piezas` del paciente no cambian, y la respuesta tiene una
 *      superficie fija sin campos clinicos —ni siquiera el texto del diagnostico
 *      sembrado aparece en ella—.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.edc.admin@duodent.test';
const EMAIL_RECEPCION = 'e2e.edc.recepcion@duodent.test';
const EMAIL_DOCTOR = 'e2e.edc.doctor@duodent.test';
const EMAIL_PACIENTE = 'e2e.edc.paciente@duodent.test';
const EMAIL_PACIENTE_B = 'e2e.edc.paciente.b@duodent.test';
const EMAILS = [
  EMAIL_ADMIN,
  EMAIL_RECEPCION,
  EMAIL_DOCTOR,
  EMAIL_PACIENTE,
  EMAIL_PACIENTE_B,
];

const COOKIE_SESION = 'duodent_session';
const COOKIE_CSRF = 'csrf_token';
const MARCA_CLINICA = 'DIAGNOSTICO-QUE-NO-DEBE-SALIR';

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

describe('Estado de cuenta y abonos (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;

  const ids: Record<string, string> = {};
  let pacienteId: string;
  let pacienteBId: string;
  let citaId: string;
  let citaAjenaId: string;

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
      [EMAIL_PACIENTE_B, RolUsuario.PACIENTE],
    ];
    for (const [email, rol] of cuentas) {
      const usuario = await prisma.usuario.create({
        data: { email, passwordHash, rol },
      });
      ids[email] = usuario.id;
    }

    const doctor = await prisma.doctor.create({
      data: {
        usuarioId: ids[EMAIL_DOCTOR],
        especialidad: 'ODONTOLOGIA_GENERAL',
        numeroColegiatura: 'EDC-1',
      },
    });
    const crearPaciente = (email: string, nombre: string) =>
      prisma.paciente.create({
        data: {
          usuarioId: ids[email],
          responsableUsuarioId: ids[email],
          nombreCompleto: nombre,
          fechaNacimiento: new Date('1990-05-20T00:00:00.000Z'),
        },
      });
    pacienteId = (await crearPaciente(EMAIL_PACIENTE, 'Paciente Con Deuda')).id;
    pacienteBId = (await crearPaciente(EMAIL_PACIENTE_B, 'Paciente Ajeno')).id;

    const tipo = await prisma.tipoTratamiento.create({
      data: {
        doctorId: doctor.id,
        nombre: 'Endodoncia molar',
        precioBase: '600.00',
        duracionMinutos: 60,
      },
    });
    const crearCita = (paciente: string, inicio: string, fin: string) =>
      prisma.cita.create({
        data: {
          pacienteId: paciente,
          doctorId: doctor.id,
          tipoTratamientoId: tipo.id,
          fechaHoraInicio: new Date(inicio),
          fechaHoraFin: new Date(fin),
          creadoPor: ids[EMAIL_RECEPCION],
        },
      });
    citaId = (
      await crearCita(
        pacienteId,
        '2030-03-04T14:00:00.000Z',
        '2030-03-04T15:00:00.000Z',
      )
    ).id;
    citaAjenaId = (
      await crearCita(
        pacienteBId,
        '2030-03-05T14:00:00.000Z',
        '2030-03-05T15:00:00.000Z',
      )
    ).id;

    // Lo clinico del paciente: una ficha cuyo texto no debe salir NUNCA por el
    // estado de cuenta, y que tiene que seguir intacta despues de cobrar.
    await prisma.fichaClinica.create({
      data: {
        pacienteId,
        doctorId: doctor.id,
        citaId,
        diagnosticoCifrado: Buffer.from(MARCA_CLINICA),
      },
    });

    // La deuda: el cargo del tratamiento, asentado por recepcion en el ledger.
    await prisma.transaccionFinanciera.create({
      data: {
        pacienteId,
        citaId,
        tipoMovimiento: 'CARGO',
        monto: '600.00',
        registradoPor: ids[EMAIL_RECEPCION],
      },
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

  /** Ledger y fichas son append-only: se desactivan sus triggers para limpiar. */
  async function limpiar(): Promise<void> {
    const tablas = ['transacciones_financieras', 'fichas_clinicas'];
    for (const tabla of tablas) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "${tabla}" DISABLE TRIGGER USER`,
      );
    }
    try {
      const usuarios = await prisma.usuario.findMany({
        where: { email: { in: EMAILS } },
      });
      const idsUsuarios = usuarios.map((u) => u.id);
      if (idsUsuarios.length === 0) {
        return;
      }
      const pacientes = await prisma.paciente.findMany({
        where: { usuarioId: { in: idsUsuarios } },
      });
      const idsPacientes = pacientes.map((p) => p.id);
      const doctores = await prisma.doctor.findMany({
        where: { usuarioId: { in: idsUsuarios } },
      });
      const idsDoctores = doctores.map((d) => d.id);

      await prisma.transaccionFinanciera.deleteMany({
        where: { pacienteId: { in: idsPacientes } },
      });
      await prisma.fichaClinica.deleteMany({
        where: { pacienteId: { in: idsPacientes } },
      });
      await prisma.cita.deleteMany({
        where: { pacienteId: { in: idsPacientes } },
      });
      await prisma.tipoTratamiento.deleteMany({
        where: { doctorId: { in: idsDoctores } },
      });
      await prisma.paciente.deleteMany({ where: { id: { in: idsPacientes } } });
      await prisma.doctor.deleteMany({ where: { id: { in: idsDoctores } } });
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
      for (const tabla of tablas) {
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "${tabla}" ENABLE TRIGGER USER`,
        );
      }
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

  const leerEstado = (sesion: Sesion, id = pacienteId) =>
    request(app.getHttpServer())
      .get(`/pacientes/${id}/estado-cuenta`)
      .set('Cookie', `${COOKIE_SESION}=${sesion.cookieSesion}`);

  const abonar = (sesion: Sesion, cuerpo: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/pagos')
      .set('Cookie', [
        `${COOKIE_SESION}=${sesion.cookieSesion}`,
        `${COOKIE_CSRF}=${sesion.csrf}`,
      ])
      .set('x-csrf-token', sesion.csrf)
      .send(cuerpo);

  const huellaClinica = async () => {
    const fichas = await prisma.fichaClinica.findMany({
      where: { pacienteId },
      orderBy: { id: 'asc' },
    });
    const piezas = await prisma.odontogramaPieza.count({
      where: { fichaClinica: { pacienteId } },
    });
    return JSON.stringify({ fichas, piezas });
  };

  // ------------------------------------------------------------------
  describe('1. Solo recepcion', () => {
    it('el ODONTOLOGO recibe 403 en GET /estado-cuenta y en POST /pagos', async () => {
      const doctor = await sesionDe(EMAIL_DOCTOR);

      await leerEstado(doctor).expect(403);
      await abonar(doctor, { pacienteId, monto: '10.00' }).expect(403);
      expect(
        await prisma.transaccionFinanciera.count({ where: { pacienteId } }),
      ).toBe(1);
    });

    it.each([EMAIL_PACIENTE, EMAIL_ADMIN])(
      '%s tambien recibe 403',
      async (email) => {
        const sesion = await sesionDe(email);

        await leerEstado(sesion).expect(403);
        await abonar(sesion, { pacienteId, monto: '10.00' }).expect(403);
      },
    );

    it('sin sesion: 401', async () => {
      await request(app.getHttpServer())
        .get(`/pacientes/${pacienteId}/estado-cuenta`)
        .expect(401);
    });
  });

  // ------------------------------------------------------------------
  describe('2. Plan de pagos sin tocar el historial clinico', () => {
    it('recepcion ve costo total, abonado y saldo deudor', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const res = await leerEstado(recepcion).expect(200);

      expect(res.body).toMatchObject({
        paciente: { id: pacienteId, nombreCompleto: 'Paciente Con Deuda' },
        costoTotal: '600.00',
        abonado: '0.00',
        saldo: '600.00',
        totalMovimientos: 1,
      });
    });

    it('dos abonos parciales: el saldo baja y el historial clinico no cambia', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      const antes = await huellaClinica();

      const primero = await abonar(recepcion, {
        pacienteId,
        citaId,
        monto: '200.00',
      }).expect(201);
      expect(primero.body).toMatchObject({
        tipoMovimiento: 'PAGO',
        monto: '-200.00',
        citaId,
        registradoPor: ids[EMAIL_RECEPCION],
      });
      await abonar(recepcion, { pacienteId, monto: '150.50' }).expect(201);

      const estado = (await leerEstado(recepcion).expect(200)).body;
      expect(estado).toMatchObject({
        costoTotal: '600.00',
        abonado: '350.50',
        saldo: '249.50',
        totalMovimientos: 3,
      });
      expect(await huellaClinica()).toBe(antes);
    });

    it('la respuesta tiene una superficie fija y ningun dato clinico', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const res = await leerEstado(recepcion).expect(200);

      expect(Object.keys(res.body).sort()).toEqual(
        [
          'abonado',
          'ajustes',
          'costoTotal',
          'movimientos',
          'paciente',
          'reembolsado',
          'saldo',
          'totalMovimientos',
        ].sort(),
      );
      expect(Object.keys(res.body.paciente).sort()).toEqual(
        ['id', 'nombreCompleto'].sort(),
      );
      const conCita = res.body.movimientos.find(
        (m: { cita: unknown }) => m.cita !== null,
      );
      expect(Object.keys(conCita.cita).sort()).toEqual(
        ['fechaHoraInicio', 'id', 'tratamiento'].sort(),
      );
      expect(conCita.cita.tratamiento).toBe('Endodoncia molar');
      expect(JSON.stringify(res.body)).not.toMatch(
        /ficha|diagnostico|notas|indicaciones|odontograma|pieza/iu,
      );
      expect(JSON.stringify(res.body)).not.toContain(MARCA_CLINICA);
    });
  });

  // ------------------------------------------------------------------
  describe('3. Validaciones del abono', () => {
    it('una cita de otro paciente: 404 y no se escribe nada', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      const antes = await prisma.transaccionFinanciera.count();

      await abonar(recepcion, {
        pacienteId,
        citaId: citaAjenaId,
        monto: '10.00',
      }).expect(404);
      expect(await prisma.transaccionFinanciera.count()).toBe(antes);
    });

    it.each(['0', '0.00', '-10.00', '10.001', 'diez'])(
      'monto %s: 400 sin escribir',
      async (monto) => {
        const recepcion = await sesionDe(EMAIL_RECEPCION);
        const antes = await prisma.transaccionFinanciera.count();

        await abonar(recepcion, { pacienteId, monto }).expect(400);
        expect(await prisma.transaccionFinanciera.count()).toBe(antes);
      },
    );

    it('paciente inexistente: 404 en el GET y en el POST', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      const fantasma = '6f1a0f3e-0000-4000-8000-0000000000ff';

      await leerEstado(recepcion, fantasma).expect(404);
      await abonar(recepcion, { pacienteId: fantasma, monto: '10.00' }).expect(
        404,
      );
    });

    it('el estado de cuenta del otro paciente no incluye los abonos de este', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const res = await leerEstado(recepcion, pacienteBId).expect(200);
      expect(res.body).toMatchObject({ saldo: '0.00', totalMovimientos: 0 });
    });
  });
});
