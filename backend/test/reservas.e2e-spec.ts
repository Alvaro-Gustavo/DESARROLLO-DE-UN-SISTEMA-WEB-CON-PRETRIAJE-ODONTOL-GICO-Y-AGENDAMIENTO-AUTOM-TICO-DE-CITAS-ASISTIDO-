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
 * Pruebas E2E de la Fase 4: reserva por el paciente y barrido de expiracion.
 *
 * Cada bloque demuestra algo que no se ve leyendo un 201:
 *
 *   BLOQUE 1 — EL PACIENTE PUEDE RESERVAR, y su cita nace RESERVADA con plazo. Es
 *   el cierre del primero de los tres huecos que comprometian el titulo de la
 *   tesis: hasta ahora `POST /citas` respondia 403 a cualquier paciente.
 *
 *   BLOQUE 2 — LA ASIGNACION FORZOSA DEL EXPEDIENTE. Un paciente que declara el
 *   expediente de otro recibe 403, y la fila NO se crea. Es la comprobacion que
 *   ningun guard puede hacer: `RolesGuard` sabe que el rol vale, no de quien es el
 *   `pacienteId` del JSON.
 *
 *   BLOQUE 3 — EL BARRIDO LIBERA LA FRANJA, demostrado end to end contra la
 *   rejilla de disponibilidad: se consulta el hueco ANTES (no se oferta, la reserva
 *   lo retiene), se ejecuta el barrido, y se consulta DESPUES (vuelve a ofertarse).
 *   Es la unica forma de probar RN-05 completa, porque une tres piezas que viven en
 *   modulos distintos: el estado, el predicado del EXCLUDE y el generador de
 *   huecos.
 *
 *   BLOQUE 4 — EL BARRIDO NO TOCA NADA MAS. Se siembran filas en los siete estados
 *   restantes y se comprueba que ninguna se mueve. El barrido usa `updateMany`, asi
 *   que NO pasa por la maquina de estados; lo que lo contiene es el filtro de su
 *   propia sentencia, y eso hay que verificarlo contra filas reales.
 *
 * Igual que las otras suites, se neutraliza el almacen del throttler.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.res.admin@duodent.test';
const EMAIL_RECEPCION = 'e2e.res.recepcion@duodent.test';
const EMAIL_ODONTOLOGO = 'e2e.res.odontologo@duodent.test';
const EMAIL_PACIENTE = 'e2e.res.paciente@duodent.test';
const EMAIL_PACIENTE_B = 'e2e.res.paciente.b@duodent.test';
/** Rol PACIENTE pero SIN fila en `pacientes`: la distincion ROL / PERFIL. */
const EMAIL_SIN_FICHA = 'e2e.res.paciente.sinficha@duodent.test';
const EMAILS = [
  EMAIL_ADMIN,
  EMAIL_RECEPCION,
  EMAIL_ODONTOLOGO,
  EMAIL_PACIENTE,
  EMAIL_PACIENTE_B,
  EMAIL_SIN_FICHA,
];

const COOKIE_SESION = 'duodent_session';
const COOKIE_CSRF = 'csrf_token';

const UUID_INEXISTENTE = '99999999-9999-4999-8999-999999999999';

/** Un lunes lejano: lejos de la frontera de 2 h de RN-03 en cualquier ejecucion. */
const LUNES = '2027-03-15';
const MARTES = '2027-03-16';

const DIAS_LABORABLES = [
  'LUNES',
  'MARTES',
  'MIERCOLES',
  'JUEVES',
  'VIERNES',
] as const;

/** Desplazamiento fijo de La Paz, calculado a mano para no usar el VO que se verifica. */
const DESPLAZAMIENTO_LA_PAZ_MINUTOS = 240;

const utc = (fechaLocal: string, hhmm: string): Date => {
  const [h, m] = hhmm.split(':').map(Number);

  return new Date(
    Date.parse(`${fechaLocal}T00:00:00.000Z`) +
      (h * 60 + m + DESPLAZAMIENTO_LA_PAZ_MINUTOS) * 60_000,
  );
};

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

interface CitaRespuesta {
  readonly id: string;
  readonly pacienteId: string;
  readonly estado: string;
  readonly reservaExpiraEn: string | null;
  readonly ocupaAgenda: boolean;
  readonly creadoPor: string;
}

interface DiaDisp {
  readonly fecha: string;
  readonly huecos: Array<{ inicio: string }>;
}

describe('Reservas del paciente y barrido de expiracion (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let barrido: ExpirarReservasVencidasUseCase;

  const ids: Record<string, string> = {};
  let doctorId: string;
  let pacienteId: string;
  let pacienteBId: string;
  let tipoTratamientoId: string;

  let sesionAdmin: Sesion;
  let sesionRecepcion: Sesion;
  let sesionOdontologo: Sesion;
  let sesionPaciente: Sesion;
  let sesionSinFicha: Sesion;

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

    /*
      SE OBTIENE EL CASO DE USO, NO SE ESPERA AL CRON.

      El planificador salta cada cinco minutos, y una prueba que lo esperara seria
      lenta e intermitente. Invocar el caso de uso prueba exactamente lo mismo que
      hace el cron —el cron no tiene logica propia, solo lo llama y traga errores—
      sin depender del reloj.
    */
    barrido = modulo.get(ExpirarReservasVencidasUseCase);

    prisma = new PrismaClient();
    await prisma.$connect();

    await verificarEsquema();
    await limpiar();

    const passwordHash = await argon2.hash(PASSWORD, PARAMETROS_ARGON2ID);
    const cuentas: Array<[string, RolUsuario]> = [
      [EMAIL_ADMIN, RolUsuario.SUPERADMIN],
      [EMAIL_RECEPCION, RolUsuario.RECEPCIONISTA],
      [EMAIL_ODONTOLOGO, RolUsuario.ODONTOLOGO],
      [EMAIL_PACIENTE, RolUsuario.PACIENTE],
      [EMAIL_PACIENTE_B, RolUsuario.PACIENTE],
      [EMAIL_SIN_FICHA, RolUsuario.PACIENTE],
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
        numeroColegiatura: 'RES-1111',
      },
    });
    doctorId = doctor.id;

    const pa = await prisma.paciente.create({
      data: {
        usuarioId: ids[EMAIL_PACIENTE],
        responsableUsuarioId: ids[EMAIL_PACIENTE],
        nombreCompleto: 'Paciente Que Reserva',
        fechaNacimiento: new Date('1990-05-20T00:00:00.000Z'),
        telefonoContacto: null,
      },
    });
    pacienteId = pa.id;

    const pb = await prisma.paciente.create({
      data: {
        usuarioId: ids[EMAIL_PACIENTE_B],
        responsableUsuarioId: ids[EMAIL_PACIENTE_B],
        nombreCompleto: 'Paciente Ajeno',
        fechaNacimiento: new Date('1985-11-02T00:00:00.000Z'),
        telefonoContacto: null,
      },
    });
    pacienteBId = pb.id;

    const tipo = await prisma.tipoTratamiento.create({
      data: {
        doctorId,
        nombre: 'Control de reservas',
        precioBase: '100.00',
        duracionMinutos: 30,
      },
    });
    tipoTratamientoId = tipo.id;

    // Jornada tipica de RN-02, para que la rejilla tenga que ofertar algo.
    await prisma.horarioLaboral.createMany({
      data: DIAS_LABORABLES.flatMap((dia) => [
        { doctorId, diaSemana: dia, minutoInicio: 540, minutoFin: 720 },
        { doctorId, diaSemana: dia, minutoInicio: 780, minutoFin: 1200 },
      ]),
    });

    sesionAdmin = await sesionDe(EMAIL_ADMIN);
    sesionRecepcion = await sesionDe(EMAIL_RECEPCION);
    sesionOdontologo = await sesionDe(EMAIL_ODONTOLOGO);
    sesionPaciente = await sesionDe(EMAIL_PACIENTE);
    sesionSinFicha = await sesionDe(EMAIL_SIN_FICHA);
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
   * Precondiciones del esquema.
   *
   * `chk_reservada_con_vencimiento` es la que sostiene el barrido: sin ella podria
   * existir una RESERVADA sin plazo, el barrido no la encontraria nunca y su franja
   * quedaria bloqueada para siempre. Si faltara, el bloque 3 pasaria a verde sin
   * cubrir ese caso.
   */
  async function verificarEsquema(): Promise<void> {
    const filas = await prisma.$queryRaw<
      Array<{ conname: string; definicion: string }>
    >`
      SELECT conname, pg_get_constraintdef(oid) AS definicion
        FROM pg_constraint
       WHERE conrelid = 'citas'::regclass
    `;

    if (!filas.some((f) => f.conname === 'chk_reservada_con_vencimiento')) {
      throw new Error(
        'ABORTADO: falta chk_reservada_con_vencimiento en citas. Sin el, una ' +
          'reserva podria existir sin plazo y el barrido no la encontraria.',
      );
    }

    const exclude = filas.find(
      (f) => f.conname === 'excl_citas_doctor_sin_solapamiento',
    );
    if (exclude === undefined || !exclude.definicion.includes("'EXPIRADA'")) {
      throw new Error(
        'ABORTADO: el EXCLUDE de citas no excluye EXPIRADA. Sin eso, expirar ' +
          'una reserva NO liberaria su franja y RN-05 seria inalcanzable.',
      );
    }
  }

  async function limpiar(): Promise<void> {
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
  }

  async function sesionDe(email: string): Promise<Sesion> {
    const csrfRes = await request(app.getHttpServer()).post('/auth/csrf');
    const csrf = leerCookie(cabecerasDe(csrfRes), COOKIE_CSRF) as string;

    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .set('Cookie', `${COOKIE_CSRF}=${csrf}`)
      .set('x-csrf-token', csrf)
      .send({ email, password: PASSWORD });

    const cookieSesion = leerCookie(
      cabecerasDe(login),
      COOKIE_SESION,
    ) as string;

    return { cookieSesion, csrf };
  }

  const postCita = (sesion: Sesion, cuerpo: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/citas')
      .set('Cookie', `${COOKIE_SESION}=${sesion.cookieSesion}; ${COOKIE_CSRF}=${sesion.csrf}`)
      .set('x-csrf-token', sesion.csrf)
      .send(cuerpo);

  const huecosDe = async (fecha: string): Promise<string[]> => {
    const res = await request(app.getHttpServer())
      .get('/disponibilidad')
      .set('Cookie', `${COOKIE_SESION}=${sesionPaciente.cookieSesion}`)
      .query({ doctorId, desde: fecha, hasta: fecha });

    const dias = (res.body as { dias: DiaDisp[] }).dias;

    return dias[0].huecos.map((h) => h.inicio);
  };

  const cuerpoPara = (fecha: string, inicio: string, fin: string) => ({
    doctorId,
    tipoTratamientoId,
    fechaHoraInicio: utc(fecha, inicio).toISOString(),
    fechaHoraFin: utc(fecha, fin).toISOString(),
  });

  // ---------------------------------------------------------------- BLOQUE 1

  describe('1. El paciente puede reservar (RF-07, RN-05)', () => {
    let creada: CitaRespuesta;

    it('POST /citas responde 201 a un PACIENTE', async () => {
      const res = await postCita(
        sesionPaciente,
        cuerpoPara(LUNES, '09:00', '09:30'),
      );

      expect(res.status).toBe(201);
      creada = res.body as CitaRespuesta;
    });

    it('la cita nace RESERVADA, no AGENDADA', () => {
      expect(creada.estado).toBe('RESERVADA');
    });

    /*
      EL PLAZO SALE EN LA RESPUESTA.

      Es lo unico accionable que el paciente recibe: sin este dato no sabria cuanto
      tiempo tiene para pagar, y su reserva se expiraria sin aviso.
    */
    it('la respuesta trae el plazo de retencion', () => {
      expect(creada.reservaExpiraEn).not.toBeNull();
      expect(new Date(creada.reservaExpiraEn as string).getTime()).toBeGreaterThan(
        Date.now(),
      );
    });

    it('RESERVADA ocupa agenda: la retencion retiene de verdad', () => {
      expect(creada.ocupaAgenda).toBe(true);
    });

    it('el expediente es el del token y `creadoPor` el usuario', () => {
      expect(creada.pacienteId).toBe(pacienteId);
      expect(creada.creadoPor).toBe(ids[EMAIL_PACIENTE]);
    });

    it('la franja reservada desaparece de la oferta', async () => {
      const huecos = await huecosDe(LUNES);

      expect(huecos).not.toContain('09:00');
      expect(huecos).toContain('09:30');
    });

    it('el plazo guardado respeta el tope de 24 h de RN-05', async () => {
      const fila = await prisma.cita.findUnique({ where: { id: creada.id } });
      const limite = Date.now() + 24 * 3_600_000 + 60_000;

      expect(fila?.reservaExpiraEn).not.toBeNull();
      expect((fila?.reservaExpiraEn as Date).getTime()).toBeLessThanOrEqual(limite);
    });

    it('rechaza reservar con menos de 2 h de anticipacion (RN-03)', async () => {
      const dentroDeUnaHora = new Date(Date.now() + 3_600_000);
      const res = await postCita(sesionPaciente, {
        doctorId,
        tipoTratamientoId,
        fechaHoraInicio: dentroDeUnaHora.toISOString(),
        fechaHoraFin: new Date(
          dentroDeUnaHora.getTime() + 30 * 60_000,
        ).toISOString(),
      });

      expect(res.status).toBe(400);
    });

    it('el ODONTOLOGO sigue sin poder agendar: 403', async () => {
      const res = await postCita(
        sesionOdontologo,
        cuerpoPara(MARTES, '09:00', '09:30'),
      );

      expect(res.status).toBe(403);
    });
  });

  // ---------------------------------------------------------------- BLOQUE 2

  describe('2. Asignacion forzosa del expediente', () => {
    /*
      LA PRUEBA CENTRAL DE LA APERTURA AL PACIENTE.

      `RolesGuard` ya dejo pasar la peticion —el rol es valido para el endpoint—,
      asi que esto solo lo puede rechazar el caso de uso. Es la autorizacion de dos
      escalones de ASVS V4.1.3.
    */
    it('403 si el paciente declara el expediente de otro', async () => {
      const res = await postCita(sesionPaciente, {
        ...cuerpoPara(MARTES, '10:00', '10:30'),
        pacienteId: pacienteBId,
      });

      expect(res.status).toBe(403);
    });

    it('y NO se crea ninguna fila para el expediente ajeno', async () => {
      const cuantas = await prisma.cita.count({
        where: { pacienteId: pacienteBId },
      });

      expect(cuantas).toBe(0);
    });

    it('el 403 explica que corregir: su texto SI llega al cliente', async () => {
      const res = await postCita(sesionPaciente, {
        ...cuerpoPara(MARTES, '10:00', '10:30'),
        pacienteId: pacienteBId,
      });

      expect(JSON.stringify(res.body)).toContain('para usted mismo');
    });

    it('201 si el paciente declara su PROPIO expediente', async () => {
      const res = await postCita(sesionPaciente, {
        ...cuerpoPara(MARTES, '11:00', '11:30'),
        pacienteId,
      });

      expect(res.status).toBe(201);
      expect((res.body as CitaRespuesta).pacienteId).toBe(pacienteId);
    });

    it('403 si inventa un expediente que no existe', async () => {
      const res = await postCita(sesionPaciente, {
        ...cuerpoPara(MARTES, '12:00', '12:30'),
        pacienteId: UUID_INEXISTENTE,
      });

      // 403 y NO 404: no se consulta si existe, se compara con el propio. Asi el
      // endpoint no sirve para averiguar que identificadores estan dados de alta.
      expect(res.status).toBe(403);
    });

    it('409 si la cuenta de paciente no tiene ficha dada de alta', async () => {
      const res = await postCita(
        sesionSinFicha,
        cuerpoPara(MARTES, '13:00', '13:30'),
      );

      expect(res.status).toBe(409);
    });

    it('recepcion SI puede agendar para cualquier expediente, y nace AGENDADA', async () => {
      const res = await postCita(sesionRecepcion, {
        ...cuerpoPara(MARTES, '14:00', '14:30'),
        pacienteId: pacienteBId,
      });

      expect(res.status).toBe(201);
      const cita = res.body as CitaRespuesta;
      expect(cita.pacienteId).toBe(pacienteBId);
      expect(cita.estado).toBe('AGENDADA');
      expect(cita.reservaExpiraEn).toBeNull();
    });

    it('400 si recepcion no declara el beneficiario', async () => {
      const res = await postCita(
        sesionRecepcion,
        cuerpoPara(MARTES, '15:00', '15:30'),
      );

      expect(res.status).toBe(400);
    });
  });

  // ---------------------------------------------------------------- BLOQUE 3

  describe('3. El barrido libera la franja (RN-05)', () => {
    const FECHA = '2027-04-19'; // otro lunes, aislado de los bloques anteriores
    let reservaId: string;

    /*
      SE SIEMBRA UNA RESERVA YA VENCIDA.

      La cita es futura —abril de 2027— pero su PLAZO DE PAGO esta en el pasado. Es
      un estado legitimo: alguien reservo, no pago, y el plazo lapso. Es exactamente
      lo que el barrido tiene que encontrar.

      Se inserta por Prisma y no por HTTP porque el endpoint, correctamente, nunca
      crearia un plazo vencido: `RetencionDeReserva` lo rechaza.
    */
    beforeAll(async () => {
      const cita = await prisma.cita.create({
        data: {
          pacienteId,
          doctorId,
          tipoTratamientoId,
          fechaHoraInicio: utc(FECHA, '16:00'),
          fechaHoraFin: utc(FECHA, '17:00'),
          estado: EstadoCita.RESERVADA,
          reservaExpiraEn: new Date('2020-01-01T00:00:00.000Z'),
          creadoPor: ids[EMAIL_ADMIN],
        },
      });
      reservaId = cita.id;
    });

    it('ANTES del barrido la franja NO se oferta: la reserva la retiene', async () => {
      const huecos = await huecosDe(FECHA);

      expect(huecos).not.toContain('16:00');
      expect(huecos).not.toContain('16:30');
      expect(huecos).toContain('17:00');
    });

    it('el barrido expira la reserva vencida', async () => {
      const expiradas = await barrido.ejecutar();

      expect(expiradas).toBeGreaterThanOrEqual(1);

      const fila = await prisma.cita.findUnique({ where: { id: reservaId } });
      expect(fila?.estado).toBe(EstadoCita.EXPIRADA);
    });

    /*
      LA AFIRMACION CENTRAL DE LA FASE, PROBADA END TO END.

      RN-05: «una reserva sin pago confirmado expira sola y su franja vuelve a
      ofertarse». Las tres piezas que lo hacen posible viven en sitios distintos —el
      estado EXPIRADA en el enum, su exclusion en el predicado del EXCLUDE, y el
      generador de huecos en otro modulo— y esta es la unica prueba que las une.
    */
    it('DESPUES del barrido la franja vuelve a ofertarse', async () => {
      const huecos = await huecosDe(FECHA);

      expect(huecos).toContain('16:00');
      expect(huecos).toContain('16:30');
    });

    it('el plazo NO se limpia: queda constancia de hasta cuando estuvo retenida', async () => {
      const fila = await prisma.cita.findUnique({ where: { id: reservaId } });

      expect(fila?.reservaExpiraEn).not.toBeNull();
    });

    /*
      IDEMPOTENTE, que es lo que permite programarlo en proceso sin coordinacion.

      Dos instancias del backend ejecutando su cron a la vez no se estorban: la
      segunda no encuentra filas porque el filtro `estado = 'RESERVADA'` va dentro de
      la misma sentencia.
    */
    it('un segundo barrido no vuelve a moverla', async () => {
      const expiradas = await barrido.ejecutar();

      expect(expiradas).toBe(0);

      const fila = await prisma.cita.findUnique({ where: { id: reservaId } });
      expect(fila?.estado).toBe(EstadoCita.EXPIRADA);
    });

    it('la franja liberada se puede volver a reservar', async () => {
      const res = await postCita(
        sesionPaciente,
        cuerpoPara(FECHA, '16:00', '16:30'),
      );

      expect(res.status).toBe(201);
      expect((res.body as CitaRespuesta).estado).toBe('RESERVADA');
    });
  });

  // ---------------------------------------------------------------- BLOQUE 4

  describe('4. El barrido no toca nada que no sea una reserva vencida', () => {
    const FECHA = '2027-05-17'; // otro lunes
    const sembradas: Record<string, string> = {};

    /*
      El barrido usa `updateMany`, asi que NO pasa por `Cita.cambiarEstado` y la
      maquina de estados no lo vigila. Lo que lo contiene es el filtro de su propia
      sentencia, y eso solo se puede comprobar con filas reales en los demas
      estados.
    */
    beforeAll(async () => {
      const otros: Array<[EstadoCita, string]> = [
        [EstadoCita.AGENDADA, '09:00'],
        [EstadoCita.CONFIRMADA, '09:30'],
        [EstadoCita.CHECKIN, '10:00'],
        [EstadoCita.EN_ATENCION, '10:30'],
        [EstadoCita.COMPLETADA, '11:00'],
        [EstadoCita.NO_ASISTIO, '11:30'],
        [EstadoCita.CANCELADA, '13:00'],
      ];

      for (const [estado, hora] of otros) {
        const cita = await prisma.cita.create({
          data: {
            pacienteId,
            doctorId,
            tipoTratamientoId,
            fechaHoraInicio: utc(FECHA, hora),
            fechaHoraFin: new Date(utc(FECHA, hora).getTime() + 30 * 60_000),
            estado,
            creadoPor: ids[EMAIL_ADMIN],
          },
        });
        sembradas[estado] = cita.id;
      }

      // Y una RESERVADA cuyo plazo NO ha vencido.
      const vigente = await prisma.cita.create({
        data: {
          pacienteId,
          doctorId,
          tipoTratamientoId,
          fechaHoraInicio: utc(FECHA, '14:00'),
          fechaHoraFin: utc(FECHA, '14:30'),
          estado: EstadoCita.RESERVADA,
          reservaExpiraEn: new Date(Date.now() + 12 * 3_600_000),
          creadoPor: ids[EMAIL_ADMIN],
        },
      });
      sembradas['RESERVADA_VIGENTE'] = vigente.id;
    });

    it('el barrido no encuentra nada que expirar', async () => {
      await expect(barrido.ejecutar()).resolves.toBe(0);
    });

    it('ninguna cita de los otros siete estados se movio', async () => {
      for (const estado of [
        EstadoCita.AGENDADA,
        EstadoCita.CONFIRMADA,
        EstadoCita.CHECKIN,
        EstadoCita.EN_ATENCION,
        EstadoCita.COMPLETADA,
        EstadoCita.NO_ASISTIO,
        EstadoCita.CANCELADA,
      ]) {
        const fila = await prisma.cita.findUnique({
          where: { id: sembradas[estado] },
        });

        expect(fila?.estado).toBe(estado);
      }
    });

    /*
      LA RESERVA VIGENTE SOBREVIVE.

      Es el borde que separa «el barrido funciona» de «el barrido arrasa»: si
      comparara con `<=` o ignorara el plazo, expiraria reservas que el paciente
      todavia esta a tiempo de pagar.
    */
    it('una RESERVADA con plazo vigente sobrevive al barrido', async () => {
      const fila = await prisma.cita.findUnique({
        where: { id: sembradas['RESERVADA_VIGENTE'] },
      });

      expect(fila?.estado).toBe(EstadoCita.RESERVADA);
    });

    it('la franja de la reserva vigente sigue retenida', async () => {
      const huecos = await huecosDe(FECHA);

      expect(huecos).not.toContain('14:00');
    });

    it('el admin tambien puede consultar la agenda del dia sembrado', async () => {
      const res = await request(app.getHttpServer())
        .get('/citas')
        .set('Cookie', `${COOKIE_SESION}=${sesionAdmin.cookieSesion}`)
        .query({ doctorId, pagina: 1, tamanoPagina: 50 });

      expect(res.status).toBe(200);
    });
  });
});
