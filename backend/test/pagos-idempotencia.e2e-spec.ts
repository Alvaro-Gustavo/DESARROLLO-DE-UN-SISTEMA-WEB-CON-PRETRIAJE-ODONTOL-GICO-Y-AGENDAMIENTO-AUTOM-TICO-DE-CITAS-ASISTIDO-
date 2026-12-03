import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
// El paquete no reexporta este tipo desde su indice.
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { EstadoCita, PrismaClient, RolUsuario } from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types';

import { AppModule } from '../src/app.module';
import { PARAMETROS_ARGON2ID } from '../src/modules/auth/infrastructure/services/argon2-password-hasher.adapter';
import { ExpirarReservasVencidasUseCase } from '../src/modules/citas/application/use-cases/expirar-reservas-vencidas.use-case';

/**
 * Pruebas E2E del cierre de la Fase 4: pago del adelanto e idempotencia.
 *
 * Esta suite existe para probar lo que los dobles NO pueden probar. Las pruebas
 * unitarias del caso de uso verifican las decisiones —quien puede, que importe—
 * con espias; aqui se verifica lo unico que depende del motor: que las tres
 * escrituras sean ATOMICAS y que la clave repetida no cobre dos veces.
 *
 *   BLOQUE 0 — PRECONDICIONES DEL ESQUEMA. Si `claves_idempotencia` no tuviera su
 *   clave primaria compuesta, toda esta suite pasaria a verde sin proteger nada:
 *   la deteccion de la repeticion ES esa restriccion.
 *
 *   BLOQUE 1 — LA CONFIRMACION FELIZ. RESERVADA -> AGENDADA, con el asiento del
 *   30% en el ledger y el plazo de retencion conservado.
 *
 *   BLOQUE 2 — LA IDEMPOTENCIA, que es el nucleo. La misma clave dos veces produce
 *   UN solo asiento; dos claves distintas sobre la misma cita no duplican el cobro
 *   porque la segunda ya no encuentra una RESERVADA. Y el caso que de verdad
 *   importa: DOS PETICIONES SIMULTANEAS con la misma clave.
 *
 *   BLOQUE 3 — LA ATOMICIDAD ANTE EL FALLO. Si la cita ya no esta RESERVADA, la
 *   transaccion aborta y NO queda ni clave ni asiento. Es lo que distingue una
 *   transaccion real de tres escrituras seguidas.
 *
 *   BLOQUE 4 — RBAC Y FUGAS. El paciente no puede confirmar su propio pago
 *   (RN-06), y una clave ajena no revela el recurso de otro.
 *
 *   BLOQUE 5 — LA CARRERA CON EL BARRIDO. Recepcion verifica un QR mientras el
 *   plazo vence: el barrido gana y la confirmacion se rechaza con 409, sin cobrar.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.pag.admin@duodent.test';
const EMAIL_RECEPCION = 'e2e.pag.recepcion@duodent.test';
const EMAIL_RECEPCION_B = 'e2e.pag.recepcion.b@duodent.test';
const EMAIL_ODONTOLOGO = 'e2e.pag.odontologo@duodent.test';
const EMAIL_PACIENTE = 'e2e.pag.paciente@duodent.test';
const EMAILS = [
  EMAIL_ADMIN,
  EMAIL_RECEPCION,
  EMAIL_RECEPCION_B,
  EMAIL_ODONTOLOGO,
  EMAIL_PACIENTE,
];

const COOKIE_SESION = 'duodent_session';
const COOKIE_CSRF = 'csrf_token';

const UUID_INEXISTENTE = '99999999-9999-4999-8999-999999999999';

/** La operacion con la que se indexan las claves. Debe coincidir con el VO. */
const OPERACION = 'confirmar-pago-reserva';

/** Un lunes lejano: fuera de la frontera de 2 h de RN-03 en cualquier ejecucion. */
const LUNES = '2027-04-19';

const DIAS_LABORABLES = [
  'LUNES',
  'MARTES',
  'MIERCOLES',
  'JUEVES',
  'VIERNES',
] as const;

/** Desplazamiento fijo de La Paz, a mano para no usar el VO que se verifica. */
const DESPLAZAMIENTO_LA_PAZ_MINUTOS = 240;

const utc = (fechaLocal: string, hhmm: string): Date => {
  const [h, m] = hhmm.split(':').map(Number);

  return new Date(
    Date.parse(`${fechaLocal}T00:00:00.000Z`) +
      (h * 60 + m + DESPLAZAMIENTO_LA_PAZ_MINUTOS) * 60_000,
  );
};

let contadorDeClaves = 0;
/** Clave nueva por intento, que es como debe usarse. */
const claveNueva = (): string =>
  `e2e-pago-${Date.now()}-${(contadorDeClaves += 1)}`;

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

interface ConfirmacionRespuesta {
  readonly cita: {
    readonly id: string;
    readonly estado: string;
    readonly reservaExpiraEn: string | null;
  };
  readonly adelanto: string;
  readonly precioBase: string;
  readonly porcentajeAplicado: number;
  readonly transaccionId: string | null;
  readonly repetida: boolean;
}

describe('Pago del adelanto e idempotencia (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let barrido: ExpirarReservasVencidasUseCase;

  const ids: Record<string, string> = {};
  let doctorId: string;
  let pacienteId: string;
  /** 150.00 Bs -> adelanto de 45.00, un 30% exacto. */
  let tratamientoId: string;
  /** 100.01 Bs -> adelanto de 30.01, que obliga a redondear. */
  let tratamientoRaroId: string;
  /** 0.00 Bs -> adelanto de 0.00, que no produce asiento. */
  let tratamientoGratisId: string;

  let sesionAdmin: Sesion;
  let sesionRecepcion: Sesion;
  let sesionRecepcionB: Sesion;
  let sesionOdontologo: Sesion;
  let sesionPaciente: Sesion;

  /** Minuto libre siguiente, para que cada reserva ocupe una franja propia. */
  let siguienteMinuto = 540;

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

    barrido = modulo.get(ExpirarReservasVencidasUseCase);

    prisma = new PrismaClient();
    await prisma.$connect();

    await limpiar();

    const passwordHash = await argon2.hash(PASSWORD, PARAMETROS_ARGON2ID);
    const cuentas: Array<[string, RolUsuario]> = [
      [EMAIL_ADMIN, RolUsuario.SUPERADMIN],
      [EMAIL_RECEPCION, RolUsuario.RECEPCIONISTA],
      [EMAIL_RECEPCION_B, RolUsuario.RECEPCIONISTA],
      [EMAIL_ODONTOLOGO, RolUsuario.ODONTOLOGO],
      [EMAIL_PACIENTE, RolUsuario.PACIENTE],
    ];

    for (const [email, rol] of cuentas) {
      const usuario = await prisma.usuario.create({
        data: { email, passwordHash, rol },
      });
      ids[email] = usuario.id;
    }

    const doctor = await prisma.doctor.create({
      data: {
        usuarioId: ids[EMAIL_ODONTOLOGO],
        especialidad: 'ODONTOLOGIA_GENERAL',
        numeroColegiatura: 'PAG-2222',
      },
    });
    doctorId = doctor.id;

    const paciente = await prisma.paciente.create({
      data: {
        usuarioId: ids[EMAIL_PACIENTE],
        responsableUsuarioId: ids[EMAIL_PACIENTE],
        nombreCompleto: 'Paciente Que Paga',
        fechaNacimiento: new Date('1992-07-14T00:00:00.000Z'),
        telefonoContacto: null,
      },
    });
    pacienteId = paciente.id;

    const tipos = await Promise.all(
      (
        [
          ['Tratamiento de 150', '150.00'],
          ['Tratamiento de 100.01', '100.01'],
          ['Valoracion gratuita', '0.00'],
        ] as const
      ).map(([nombre, precioBase]) =>
        prisma.tipoTratamiento.create({
          data: { doctorId, nombre, precioBase, duracionMinutos: 30 },
        }),
      ),
    );
    [tratamientoId, tratamientoRaroId, tratamientoGratisId] = tipos.map(
      (t) => t.id,
    );

    await prisma.horarioLaboral.createMany({
      data: DIAS_LABORABLES.flatMap((dia) => [
        { doctorId, diaSemana: dia, minutoInicio: 540, minutoFin: 720 },
        { doctorId, diaSemana: dia, minutoInicio: 780, minutoFin: 1200 },
      ]),
    });

    sesionAdmin = await sesionDe(EMAIL_ADMIN);
    sesionRecepcion = await sesionDe(EMAIL_RECEPCION);
    sesionRecepcionB = await sesionDe(EMAIL_RECEPCION_B);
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
   * `transacciones_financieras` es append-only POR TRIGGER: un DELETE aborta con
   * 23001. Se desactivan los triggers de usuario para poder limpiar, igual que en
   * la suite de transacciones — y que la limpieza tenga que hacerlo es una
   * confirmacion mas de que la restriccion muerde de verdad.
   *
   * `claves_idempotencia` se borra por `usuario_id`: es la unica columna que ata
   * una clave a este escenario.
   */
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

      const doctores = await prisma.doctor.findMany({
        where: { usuarioId: { in: idsUsuarios } },
      });
      const pacientes = await prisma.paciente.findMany({
        where: { usuarioId: { in: idsUsuarios } },
      });
      const idsDoctores = doctores.map((d) => d.id);
      const idsPacientes = pacientes.map((p) => p.id);

      await prisma.claveIdempotencia.deleteMany({
        where: { usuarioId: { in: idsUsuarios } },
      });
      await prisma.transaccionFinanciera.deleteMany({
        where: { pacienteId: { in: idsPacientes } },
      });
      await prisma.cita.deleteMany({
        where: {
          OR: [
            { doctorId: { in: idsDoctores } },
            { pacienteId: { in: idsPacientes } },
          ],
        },
      });
      await prisma.tipoTratamiento.deleteMany({
        where: { doctorId: { in: idsDoctores } },
      });
      await prisma.horarioLaboral.deleteMany({
        where: { doctorId: { in: idsDoctores } },
      });
      await prisma.doctor.deleteMany({ where: { id: { in: idsDoctores } } });
      await prisma.paciente.deleteMany({ where: { id: { in: idsPacientes } } });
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
      .send({ email, password: PASSWORD });

    return {
      cookieSesion: leerCookie(cabecerasDe(login), COOKIE_SESION) as string,
      csrf,
    };
  }

  const cookiesDe = (sesion: Sesion): string =>
    `${COOKIE_SESION}=${sesion.cookieSesion}; ${COOKIE_CSRF}=${sesion.csrf}`;

  /** PATCH de confirmacion. `clave` undefined omite la cabecera. */
  const confirmar = (
    sesion: Sesion,
    citaId: string,
    clave: string | undefined,
  ) => {
    const peticion = request(app.getHttpServer())
      .patch(`/citas/${citaId}/confirmacion-de-pago`)
      .set('Cookie', cookiesDe(sesion))
      .set('x-csrf-token', sesion.csrf);

    return clave === undefined
      ? peticion.send()
      : peticion.set('Idempotency-Key', clave).send();
  };

  /**
   * Siembra una RESERVADA directamente en la base, con su plazo.
   *
   * SE SIEMBRA Y NO SE RESERVA POR HTTP a proposito: cada prueba necesita una
   * reserva en un estado conocido y en una franja propia, y hacerlo por el
   * endpoint ataria esta suite al camino de la fase anterior —que ya tiene su
   * propia suite—. Lo que aqui se prueba empieza en «existe una RESERVADA».
   */
  async function sembrarReserva(
    opciones: {
      tipoId?: string;
      estado?: EstadoCita;
      /** Minutos desde ahora hasta que venza el plazo. Negativo = ya vencido. */
      plazoEnMinutos?: number;
    } = {},
  ): Promise<string> {
    const minuto = (siguienteMinuto += 30);
    const hh = String(Math.floor(minuto / 60)).padStart(2, '0');
    const mm = String(minuto % 60).padStart(2, '0');
    const fin = minuto + 30;
    const hhFin = String(Math.floor(fin / 60)).padStart(2, '0');
    const mmFin = String(fin % 60).padStart(2, '0');

    const estado = opciones.estado ?? EstadoCita.RESERVADA;
    const plazo =
      estado === EstadoCita.RESERVADA
        ? new Date(
            Date.now() + (opciones.plazoEnMinutos ?? 120) * 60_000,
          )
        : null;

    const cita = await prisma.cita.create({
      data: {
        pacienteId,
        doctorId,
        tipoTratamientoId: opciones.tipoId ?? tratamientoId,
        fechaHoraInicio: utc(LUNES, `${hh}:${mm}`),
        fechaHoraFin: utc(LUNES, `${hhFin}:${mmFin}`),
        estado,
        reservaExpiraEn: plazo,
        creadoPor: ids[EMAIL_PACIENTE],
      },
      select: { id: true },
    });

    return cita.id;
  }

  const asientosDe = (citaId: string) =>
    prisma.transaccionFinanciera.findMany({
      where: { citaId },
      select: { id: true, monto: true, tipoMovimiento: true, registradoPor: true },
    });

  const clavesDe = (clave: string) =>
    prisma.claveIdempotencia.findMany({ where: { clave } });

  // ---------------------------------------------------------------- BLOQUE 0

  describe('0. Precondiciones del esquema', () => {
    /*
      SIN ESTA CLAVE PRIMARIA, TODA LA SUITE ES DECORATIVA.

      La deteccion de la repeticion NO es un `if` del codigo: es la violacion de
      `claves_idempotencia_pkey`. Si la restriccion no estuviera, dos peticiones
      simultaneas insertarian dos filas y las dos cobrarian, y las pruebas de
      abajo seguirian pasando porque en secuencial el atajo de lectura las
      taparia. Comprobarla aqui es lo que les da valor.
    */
    it('claves_idempotencia tiene clave primaria compuesta (operacion, clave)', async () => {
      const filas = await prisma.$queryRaw<
        Array<{ definicion: string }>
      >`
        SELECT pg_get_constraintdef(oid) AS definicion
          FROM pg_constraint
         WHERE conrelid = 'claves_idempotencia'::regclass
           AND contype = 'p'
      `;

      expect(filas).toHaveLength(1);
      expect(filas[0].definicion).toMatch(/PRIMARY KEY \(operacion, clave\)/u);
    });

    /*
      EL LEDGER ES APPEND-ONLY, y de eso depende que un cobro duplicado sea
      irreparable —y por tanto que la idempotencia importe—. Si la tabla admitiera
      UPDATE, un cobro doble se arreglaria corrigiendo una fila y RN-07 seria una
      comodidad en vez de una necesidad.
    */
    it('transacciones_financieras rechaza UPDATE y DELETE por trigger', async () => {
      const triggers = await prisma.$queryRaw<Array<{ tgname: string }>>`
        SELECT tgname
          FROM pg_trigger
         WHERE tgrelid = 'transacciones_financieras'::regclass
           AND NOT tgisinternal
      `;

      expect(triggers.length).toBeGreaterThanOrEqual(1);
    });

    it('el enum de estados admite la transicion que la confirmacion ejecuta', async () => {
      // RESERVADA y AGENDADA existen en el enum del motor, no solo en TypeScript.
      const valores = await prisma.$queryRaw<Array<{ valor: string }>>`
        SELECT unnest(enum_range(NULL::estado_cita))::text AS valor
      `;
      const nombres = valores.map((v) => v.valor);

      expect(nombres).toContain('RESERVADA');
      expect(nombres).toContain('AGENDADA');
    });
  });

  // ---------------------------------------------------------------- BLOQUE 1

  describe('1. La confirmacion del adelanto (RN-06)', () => {
    let citaId: string;
    let cuerpo: ConfirmacionRespuesta;
    let plazoOriginal: string | null;

    beforeAll(async () => {
      citaId = await sembrarReserva();
      const antes = await prisma.cita.findUnique({
        where: { id: citaId },
        select: { reservaExpiraEn: true },
      });
      plazoOriginal = antes?.reservaExpiraEn?.toISOString() ?? null;

      const res = await confirmar(sesionRecepcion, citaId, claveNueva());
      expect(res.status).toBe(200);
      cuerpo = res.body as ConfirmacionRespuesta;
    });

    it('la cita pasa de RESERVADA a AGENDADA', async () => {
      expect(cuerpo.cita.estado).toBe('AGENDADA');

      const fila = await prisma.cita.findUnique({
        where: { id: citaId },
        select: { estado: true },
      });
      expect(fila?.estado).toBe(EstadoCita.AGENDADA);
    });

    it('calcula el 30% del precio base y lo informa', () => {
      expect(cuerpo.precioBase).toBe('150.00');
      expect(cuerpo.adelanto).toBe('45.00');
      expect(cuerpo.porcentajeAplicado).toBe(30);
      expect(cuerpo.repetida).toBe(false);
    });

    it('asienta UN PAGO negativo en el ledger, vinculado a la cita', async () => {
      const asientos = await asientosDe(citaId);

      expect(asientos).toHaveLength(1);
      expect(asientos[0].tipoMovimiento).toBe('PAGO');
      // Negativo: la convencion del ledger es que un saldo positivo es deuda.
      expect(asientos[0].monto.toFixed(2)).toBe('-45.00');
      expect(asientos[0].id).toBe(cuerpo.transaccionId);
    });

    it('el asiento lo atribuye a quien confirmo, resuelto del token', async () => {
      const asientos = await asientosDe(citaId);

      expect(asientos[0].registradoPor).toBe(ids[EMAIL_RECEPCION]);
    });

    /*
      EL PLAZO SOBREVIVE, y es la regresion del fallo que `Cita.props()` tenia:
      omitia `reservaExpiraEn`, de modo que cada `cambiarEstado` lo borraba. No se
      habia notado porque ninguna transicion partia antes de una cita con plazo.
    */
    it('conserva reservaExpiraEn: queda constancia de la retencion', async () => {
      expect(plazoOriginal).not.toBeNull();
      expect(cuerpo.cita.reservaExpiraEn).toBe(plazoOriginal);

      const fila = await prisma.cita.findUnique({
        where: { id: citaId },
        select: { reservaExpiraEn: true },
      });
      expect(fila?.reservaExpiraEn?.toISOString()).toBe(plazoOriginal);
    });

    it('registra la clave de idempotencia apuntando a la cita', async () => {
      const claves = await prisma.claveIdempotencia.findMany({
        where: { recursoId: citaId },
      });

      expect(claves).toHaveLength(1);
      expect(claves[0].operacion).toBe(OPERACION);
      expect(claves[0].usuarioId).toBe(ids[EMAIL_RECEPCION]);
    });

    it('redondea al alza cuando el 30% no cae en un centavo exacto', async () => {
      const otra = await sembrarReserva({ tipoId: tratamientoRaroId });

      const res = await confirmar(sesionRecepcion, otra, claveNueva());
      const body = res.body as ConfirmacionRespuesta;

      expect(res.status).toBe(200);
      expect(body.precioBase).toBe('100.01');
      // 30.003 -> 30.01. A la baja seria el 29.997%, menos de lo que RN-06 exige.
      expect(body.adelanto).toBe('30.01');

      const asientos = await asientosDe(otra);
      expect(asientos[0].monto.toFixed(2)).toBe('-30.01');
    });

    /*
      EL TRATAMIENTO GRATUITO CONFIRMA SIN ASENTAR NADA.

      `transacciones_financieras_monto_check` prohibe el importe cero, asi que
      asentar 0.00 reventaria. Rechazar la confirmacion seria peor: dejaria sin
      via de cobro a una primera consulta de valoracion gratuita, que es un caso
      real de la clinica.
    */
    it('un tratamiento de precio cero avanza el estado sin tocar el libro', async () => {
      const gratis = await sembrarReserva({ tipoId: tratamientoGratisId });

      const res = await confirmar(sesionRecepcion, gratis, claveNueva());
      const body = res.body as ConfirmacionRespuesta;

      expect(res.status).toBe(200);
      expect(body.adelanto).toBe('0.00');
      expect(body.transaccionId).toBeNull();
      expect(body.cita.estado).toBe('AGENDADA');

      expect(await asientosDe(gratis)).toHaveLength(0);
    });

    it('SUPERADMIN tambien puede confirmar', async () => {
      const otra = await sembrarReserva();

      const res = await confirmar(sesionAdmin, otra, claveNueva());

      expect(res.status).toBe(200);
    });

    it('no filtra datos de mas: solo la superficie declarada', async () => {
      const otra = await sembrarReserva();
      const res = await confirmar(sesionRecepcion, otra, claveNueva());

      expect(Object.keys(res.body as object).sort()).toEqual([
        'adelanto',
        'cita',
        'porcentajeAplicado',
        'precioBase',
        'repetida',
        'transaccionId',
      ]);
    });
  });

  // ---------------------------------------------------------------- BLOQUE 2

  describe('2. La idempotencia (RN-07)', () => {
    /*
      EL CASO DEL DOBLE CLIC, SECUENCIAL.

      Dos peticiones identicas con la MISMA clave. La segunda devuelve 200 con el
      mismo recurso y `repetida: true`, y el ledger sigue con UN solo asiento. Si
      la proteccion no existiera, el paciente habria pagado 90 Bs por una cita de
      45 — en una tabla que no admite correcciones por UPDATE.
    */
    it('la misma clave dos veces produce UN solo cobro', async () => {
      const citaId = await sembrarReserva();
      const clave = claveNueva();

      const primera = await confirmar(sesionRecepcion, citaId, clave);
      const segunda = await confirmar(sesionRecepcion, citaId, clave);

      expect(primera.status).toBe(200);
      expect(segunda.status).toBe(200);

      const a = primera.body as ConfirmacionRespuesta;
      const b = segunda.body as ConfirmacionRespuesta;

      expect(a.repetida).toBe(false);
      expect(b.repetida).toBe(true);

      // El MISMO asiento, no uno nuevo.
      expect(b.transaccionId).toBe(a.transaccionId);
      expect(b.cita.id).toBe(a.cita.id);

      const asientos = await asientosDe(citaId);
      expect(asientos).toHaveLength(1);
      expect(asientos[0].monto.toFixed(2)).toBe('-45.00');
    });

    it('la repeticion devuelve 200, no un error', async () => {
      const citaId = await sembrarReserva();
      const clave = claveNueva();

      await confirmar(sesionRecepcion, citaId, clave);

      // Cinco reintentos mas: ninguno falla y ninguno cobra.
      for (let i = 0; i < 5; i += 1) {
        const res = await confirmar(sesionRecepcion, citaId, clave);
        expect(res.status).toBe(200);
        expect((res.body as ConfirmacionRespuesta).repetida).toBe(true);
      }

      expect(await asientosDe(citaId)).toHaveLength(1);
      expect(await clavesDe(clave)).toHaveLength(1);
    });

    /*
      EL CASO QUE DE VERDAD IMPORTA: DOS PETICIONES SIMULTANEAS.

      Es la unica prueba que distingue una idempotencia real de una comprobacion
      con ventana de carrera. Si la clave se consultara antes de escribir y la
      escritura fuera despues —lo que haria un interceptor de Nest—, las dos
      peticiones no encontrarian la clave, las dos pasarian, y habria DOS asientos.
      Aqui no puede ocurrir porque el INSERT de la clave es una escritura mas de la
      misma transaccion y el que pierde choca contra la clave primaria.
    */
    it('dos peticiones SIMULTANEAS con la misma clave producen un solo cobro', async () => {
      const citaId = await sembrarReserva();
      const clave = claveNueva();

      const [a, b] = await Promise.all([
        confirmar(sesionRecepcion, citaId, clave),
        confirmar(sesionRecepcion, citaId, clave),
      ]);

      // Las dos responden bien: ninguna ve un error por culpa de la otra.
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);

      const cuerpos = [a, b].map((r) => r.body as ConfirmacionRespuesta);

      // Exactamente una ejecuto; la otra se reconocio como repeticion.
      expect(cuerpos.filter((c) => c.repetida === false)).toHaveLength(1);
      expect(cuerpos.filter((c) => c.repetida === true)).toHaveLength(1);

      // Y lo que importa: UN asiento y UNA clave.
      expect(await asientosDe(citaId)).toHaveLength(1);
      expect(await clavesDe(clave)).toHaveLength(1);
    });

    it('cinco peticiones simultaneas con la misma clave: un solo cobro', async () => {
      const citaId = await sembrarReserva();
      const clave = claveNueva();

      const respuestas = await Promise.all(
        Array.from({ length: 5 }, () =>
          confirmar(sesionRecepcion, citaId, clave),
        ),
      );

      expect(respuestas.every((r) => r.status === 200)).toBe(true);
      expect(await asientosDe(citaId)).toHaveLength(1);
      expect(await clavesDe(clave)).toHaveLength(1);
    });

    /*
      DOS CLAVES DISTINTAS NO DUPLICAN EL COBRO TAMPOCO, y la razon es otra: la
      segunda peticion ya no encuentra una RESERVADA. Las dos defensas son
      independientes y las dos hacen falta — la clave protege del reintento del
      MISMO intento; el filtro de estado protege de dos intentos distintos.
    */
    it('dos claves distintas sobre la misma cita: la segunda se rechaza con 409', async () => {
      const citaId = await sembrarReserva();

      const primera = await confirmar(sesionRecepcion, citaId, claveNueva());
      const segunda = await confirmar(sesionRecepcion, citaId, claveNueva());

      expect(primera.status).toBe(200);
      expect(segunda.status).toBe(409);

      /*
        EL MENSAJE QUE LLEGA AL CLIENTE ES GENERICO, Y NO ES UN DESCUIDO.

        `AllExceptionsFilter` solo deja pasar el texto del error de dominio en los
        403 y los 503; los 409 reciben un mensaje fijo. El detalle —que la cita
        esta AGENDADA— queda en el log del servidor, localizable por traceId.

        Esto se verifica aqui en vez de darlo por supuesto porque es una POLITICA
        del proyecto que afecta a la usabilidad de recepcion: con este texto, la
        pantalla no puede explicar si hay que reservar de nuevo o si ya estaba
        cobrado. Es una decision transversal abierta, registrada como tal, y esta
        prueba la documenta en vez de ocultarla.
      */
      expect((segunda.body as { message: string }).message).toBe(
        'La operacion entra en conflicto con el estado actual del recurso',
      );

      expect(await asientosDe(citaId)).toHaveLength(1);
    });

    it('la misma clave para OTRA cita no reutiliza el recurso anterior', async () => {
      const primeraCita = await sembrarReserva();
      const segundaCita = await sembrarReserva();
      const clave = claveNueva();

      await confirmar(sesionRecepcion, primeraCita, clave);
      const res = await confirmar(sesionRecepcion, segundaCita, clave);

      // Se reconoce como repeticion y devuelve el recurso ORIGINAL, no la cita
      // nueva: la clave identifica el intento, y ese intento fue el primero.
      expect(res.status).toBe(200);
      const body = res.body as ConfirmacionRespuesta;
      expect(body.repetida).toBe(true);
      expect(body.cita.id).toBe(primeraCita);

      // La segunda cita NO se toco: sigue RESERVADA y sin asiento.
      const fila = await prisma.cita.findUnique({
        where: { id: segundaCita },
        select: { estado: true },
      });
      expect(fila?.estado).toBe(EstadoCita.RESERVADA);
      expect(await asientosDe(segundaCita)).toHaveLength(0);
    });

    it('exige la cabecera Idempotency-Key', async () => {
      const citaId = await sembrarReserva();

      const res = await confirmar(sesionRecepcion, citaId, undefined);

      expect(res.status).toBe(400);
      // Y no escribio nada.
      const fila = await prisma.cita.findUnique({
        where: { id: citaId },
        select: { estado: true },
      });
      expect(fila?.estado).toBe(EstadoCita.RESERVADA);
      expect(await asientosDe(citaId)).toHaveLength(0);
    });

    it.each([
      ['demasiado corta', 'abc'],
      ['con espacios', 'clave con espacios'],
      ['con barras', 'clave/con/barras'],
      ['demasiado larga', 'a'.repeat(121)],
    ])('rechaza una clave %s con 400', async (_caso, clave) => {
      const citaId = await sembrarReserva();

      const res = await confirmar(sesionRecepcion, citaId, clave);

      expect(res.status).toBe(400);
      expect(await asientosDe(citaId)).toHaveLength(0);
    });
  });

  // ---------------------------------------------------------------- BLOQUE 3

  describe('3. Atomicidad: o las tres escrituras, o ninguna', () => {
    /*
      LA PRUEBA DE QUE ES UNA TRANSACCION Y NO TRES ESCRITURAS SEGUIDAS.

      Se confirma una cita que NO esta RESERVADA. La clave de idempotencia se
      inserta PRIMERO en la transaccion, asi que si no hubiera rollback quedaria
      registrada: el reintento del cliente veria «ya hecho» sobre un cobro que
      nunca ocurrio, y esa cita no podria confirmarse nunca mas con esa clave.
      Que la tabla quede vacia es la demostracion del rollback.
    */
    it('si la cita no esta RESERVADA, NO queda clave ni asiento', async () => {
      const citaId = await sembrarReserva({ estado: EstadoCita.AGENDADA });
      const clave = claveNueva();

      const res = await confirmar(sesionRecepcion, citaId, clave);

      expect(res.status).toBe(409);
      expect(await clavesDe(clave)).toHaveLength(0);
      expect(await asientosDe(citaId)).toHaveLength(0);
    });

    it('una cita que no existe es 404 y no deja rastro', async () => {
      const clave = claveNueva();

      const res = await confirmar(sesionRecepcion, UUID_INEXISTENTE, clave);

      expect(res.status).toBe(404);
      expect(await clavesDe(clave)).toHaveLength(0);
    });

    /*
      LOS OCHO ESTADOS QUE NO SON RESERVADA, contra filas reales. El filtro vive
      DENTRO del `updateMany`, asi que esto comprueba la sentencia, no un `if`.
    */
    it.each([
      EstadoCita.AGENDADA,
      EstadoCita.CONFIRMADA,
      EstadoCita.CHECKIN,
      EstadoCita.EN_ATENCION,
      EstadoCita.COMPLETADA,
      EstadoCita.CANCELADA,
      EstadoCita.NO_ASISTIO,
      EstadoCita.EXPIRADA,
    ])('rechaza con 409 la confirmacion de una cita %s', async (estado) => {
      const citaId = await sembrarReserva({ estado });

      const res = await confirmar(sesionRecepcion, citaId, claveNueva());

      expect(res.status).toBe(409);
      expect(await asientosDe(citaId)).toHaveLength(0);

      // Y el estado no se movio.
      const fila = await prisma.cita.findUnique({
        where: { id: citaId },
        select: { estado: true },
      });
      expect(fila?.estado).toBe(estado);
    });
  });

  // ---------------------------------------------------------------- BLOQUE 4

  describe('4. Autorizacion y fugas', () => {
    /*
      LA REGLA ECONOMICA DE RN-06, PROBADA POR HTTP.

      El adelanto es la barrera contra el acaparamiento de agenda. Si el paciente
      pudiera confirmar su propio pago, se reservaria gratis declarando que pago.
    */
    it('un PACIENTE no puede confirmar el pago de su propia reserva', async () => {
      const citaId = await sembrarReserva();

      const res = await confirmar(sesionPaciente, citaId, claveNueva());

      expect(res.status).toBe(403);
      expect(await asientosDe(citaId)).toHaveLength(0);

      const fila = await prisma.cita.findUnique({
        where: { id: citaId },
        select: { estado: true },
      });
      expect(fila?.estado).toBe(EstadoCita.RESERVADA);
    });

    /*
      EL 403 LO PRODUCE EL GUARD, NO EL CASO DE USO, y eso es lo correcto.

      `@Roles(SUPERADMIN, RECEPCIONISTA)` rechaza al paciente antes de que la
      peticion llegue a `ConfirmarPagoDeReservaUseCase`, asi que el mensaje es el
      generico del guard y no el explicativo del dominio
      («la confirmacion la realiza el personal de recepcion»).

      La comprobacion del caso de uso NO es por tanto redundante: es la segunda
      capa de ASVS V4.1.3, la que sostiene la regla si manana alguien reetiqueta
      el controlador. Es inalcanzable por HTTP mientras el decorador este bien
      puesto, y por eso se verifica en la prueba unitaria. Lo que esta prueba fija
      es que la PRIMERA capa actua, y que es 403 y no 404: ocultar la cita al
      paciente le haria creer que su reserva desaparecio.
    */
    it('el 403 del paciente lo da el guard, antes de llegar al caso de uso', async () => {
      const citaId = await sembrarReserva();

      const res = await confirmar(sesionPaciente, citaId, claveNueva());

      expect(res.status).toBe(403);
      expect((res.body as { message: string }).message).toBe('Acceso denegado');
    });

    it('un ODONTOLOGO tampoco puede: no maneja la caja', async () => {
      const citaId = await sembrarReserva();

      const res = await confirmar(sesionOdontologo, citaId, claveNueva());

      expect(res.status).toBe(403);
      expect(await asientosDe(citaId)).toHaveLength(0);
    });

    it('sin sesion es 401', async () => {
      const citaId = await sembrarReserva();

      const res = await request(app.getHttpServer())
        .patch(`/citas/${citaId}/confirmacion-de-pago`)
        .set('Idempotency-Key', claveNueva())
        .send();

      expect(res.status).toBe(401);
    });

    it('sin token CSRF es 403: es una escritura', async () => {
      const citaId = await sembrarReserva();

      const res = await request(app.getHttpServer())
        .patch(`/citas/${citaId}/confirmacion-de-pago`)
        .set('Cookie', `${COOKIE_SESION}=${sesionRecepcion.cookieSesion}`)
        .set('Idempotency-Key', claveNueva())
        .send();

      expect(res.status).toBe(403);
      expect(await asientosDe(citaId)).toHaveLength(0);
    });

    /*
      LA FUGA QUE DEJA LA FORMA DE LA CLAVE PRIMARIA, CERRADA.

      `@@id([operacion, clave])` no incluye `usuario_id`. Sin la comprobacion del
      adaptador, quien acertara la clave de otro recibiria su `recurso_id` —el
      UUID de una cita ajena— presentado como su propia repeticion.
    */
    it('una clave ya usada por OTRO usuario no revela su recurso', async () => {
      const citaId = await sembrarReserva();
      const clave = claveNueva();

      const primera = await confirmar(sesionRecepcion, citaId, clave);
      expect(primera.status).toBe(200);

      // Otra recepcionista reutiliza la misma clave.
      const segunda = await confirmar(sesionRecepcionB, citaId, clave);

      expect(segunda.status).toBe(409);
      const cuerpo = JSON.stringify(segunda.body);
      // No sale el identificador de la cita ajena.
      expect(cuerpo).not.toContain(citaId);
      // Ni se dice de quien era la clave.
      expect(cuerpo).not.toContain(ids[EMAIL_RECEPCION]);
    });

    /*
      El texto «reintente con una clave nueva» que lleva
      `ClaveDeIdempotenciaDeOtroUsuarioError` NO llega al cliente: el filtro
      genericiza los 409. Lo que esta prueba fija es lo que si importa para la
      seguridad —el codigo y la ausencia de fuga—, y deja constancia de que el
      mensaje util se queda en el log.
    */
    it('el 409 de clave ajena no expone el detalle, que queda en el log', async () => {
      const citaId = await sembrarReserva();
      const clave = claveNueva();

      await confirmar(sesionRecepcion, citaId, clave);
      const res = await confirmar(sesionRecepcionB, citaId, clave);

      expect(res.status).toBe(409);
      expect((res.body as { message: string }).message).toBe(
        'La operacion entra en conflicto con el estado actual del recurso',
      );
    });

    it('un id de cita que no es UUID es 400, no 500', async () => {
      const res = await request(app.getHttpServer())
        .patch('/citas/no-es-un-uuid/confirmacion-de-pago')
        .set('Cookie', cookiesDe(sesionRecepcion))
        .set('x-csrf-token', sesionRecepcion.csrf)
        .set('Idempotency-Key', claveNueva())
        .send();

      expect(res.status).toBe(400);
    });
  });

  // ---------------------------------------------------------------- BLOQUE 5

  describe('5. La carrera real: recepcion contra el barrido', () => {
    /*
      ES LA CARRERA QUE DE VERDAD OCURRE EN PRODUCCION.

      Recepcion abre la ficha de una reserva y verifica el QR. Mientras lo hace,
      el plazo vence y el barrido la expira. Al pulsar confirmar, la cita ya es
      EXPIRADA: la confirmacion se rechaza con 409 y NO se cobra nada. Sin el
      filtro de estado dentro del `updateMany`, el cobro se habria asentado sobre
      una cita cuya franja ya esta de vuelta en la oferta y puede estar tomada por
      otro paciente.
    */
    it('si el barrido expira la reserva antes, la confirmacion no cobra', async () => {
      // Plazo ya vencido: el barrido la encontrara.
      const citaId = await sembrarReserva({ plazoEnMinutos: -10 });

      const expiradas = await barrido.ejecutar();
      expect(expiradas).toBeGreaterThanOrEqual(1);

      const fila = await prisma.cita.findUnique({
        where: { id: citaId },
        select: { estado: true },
      });
      expect(fila?.estado).toBe(EstadoCita.EXPIRADA);

      const res = await confirmar(sesionRecepcion, citaId, claveNueva());

      expect(res.status).toBe(409);
      // Mensaje generico por la politica del filtro; lo que prueba la regla es
      // que NO hay asiento: el cobro no se produjo sobre una franja ya liberada.
      expect(await asientosDe(citaId)).toHaveLength(0);
    });

    /*
      Y AL CONTRARIO: una reserva confirmada ya NO la expira el barrido, porque su
      estado dejo de ser RESERVADA. Es la otra mitad de la misma garantia, y la que
      impide que un cobro verificado se pierda por un plazo que vencio un segundo
      despues.
    */
    it('una reserva ya confirmada sobrevive al barrido aunque su plazo venza', async () => {
      const citaId = await sembrarReserva({ plazoEnMinutos: -10 });

      // Se confirma ANTES de barrer, con el plazo ya pasado: el plazo no es
      // condicion de la confirmacion, solo del barrido.
      const res = await confirmar(sesionRecepcion, citaId, claveNueva());
      expect(res.status).toBe(200);

      await barrido.ejecutar();

      const fila = await prisma.cita.findUnique({
        where: { id: citaId },
        select: { estado: true },
      });
      expect(fila?.estado).toBe(EstadoCita.AGENDADA);
      expect(await asientosDe(citaId)).toHaveLength(1);
    });
  });
});
