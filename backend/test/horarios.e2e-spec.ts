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
 * Pruebas E2E de la Jornada Laboral y sus Excepciones (RN-01, RN-02, RF-18).
 *
 * Cuatro bloques justifican la suite, porque comprueban cosas que no se ven
 * leyendo un 200:
 *
 *   BLOQUE 2 — el REEMPLAZO COMPLETO es atomico e idempotente. Es la decision
 *   central del modulo: la jornada se define de golpe y no banda a banda,
 *   porque la invariante de no solapamiento es del CONJUNTO. Se verifica que
 *   enviar la misma jornada dos veces no duplica filas, y que un reemplazo
 *   rechazado NO deja al profesional sin jornada — el fallo que motivo la
 *   transaccion.
 *
 *   BLOQUE 3 — la ALINEACION A LA REJILLA de RN-01 se impone de verdad. Una
 *   banda a las 09:15 produciria huecos que el generador nunca propone, y los
 *   primeros quince minutos del dia quedarian invisibles sin error.
 *
 *   BLOQUE 5 — la ASIMETRIA DE PERMISOS entre jornada y excepciones es real y
 *   deliberada: recepcion NO reescribe la jornada semanal de un profesional
 *   —eso seria asignarle turnos sin su consentimiento— pero SI cierra su agenda
 *   de un dia concreto, porque el caso real es el odontologo que avisa por
 *   telefono de que esta enfermo y no va a entrar al sistema.
 *
 *   BLOQUE 7 — el MOTOR es la red de seguridad, no la aplicacion. Se inserta
 *   por SQL directo una banda solapada, saltandose toda la validacion de
 *   dominio, y se comprueba que `excl_horarios_doctor_sin_solapamiento` la
 *   rechaza con SQLSTATE 23P01.
 *
 * Igual que las otras suites, se neutraliza el almacen del throttler; el rate
 * limiting queda fuera de cobertura como hueco conocido.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.hor.admin@duodent.test';
const EMAIL_RECEPCION = 'e2e.hor.recepcion@duodent.test';
const EMAIL_ODONTOLOGO_A = 'e2e.hor.odontologo.a@duodent.test';
const EMAIL_ODONTOLOGO_B = 'e2e.hor.odontologo.b@duodent.test';
/** Rol ODONTOLOGO pero SIN fila en `doctores`: la distincion ROL / PERFIL. */
const EMAIL_SIN_PERFIL = 'e2e.hor.odontologo.sinperfil@duodent.test';
const EMAIL_PACIENTE = 'e2e.hor.paciente@duodent.test';
const EMAILS = [
  EMAIL_ADMIN,
  EMAIL_RECEPCION,
  EMAIL_ODONTOLOGO_A,
  EMAIL_ODONTOLOGO_B,
  EMAIL_SIN_PERFIL,
  EMAIL_PACIENTE,
];

const COOKIE_SESION = 'duodent_session';
const COOKIE_CSRF = 'csrf_token';

const UUID_INEXISTENTE = '99999999-9999-4999-8999-999999999999';

/** La jornada tipica de RN-02: lunes a viernes, con descanso de 12 a 13. */
const DIAS_LABORABLES = [
  'LUNES',
  'MARTES',
  'MIERCOLES',
  'JUEVES',
  'VIERNES',
] as const;

const jornadaTipica = (): Array<{
  dia: string;
  horaInicio: string;
  horaFin: string;
}> =>
  DIAS_LABORABLES.flatMap((dia) => [
    { dia, horaInicio: '09:00', horaFin: '12:00' },
    { dia, horaInicio: '13:00', horaFin: '20:00' },
  ]);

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

interface BandaRespuesta {
  readonly horaInicio: string;
  readonly horaFin: string;
}

interface DiaRespuesta {
  readonly dia: string;
  readonly bandas: BandaRespuesta[];
}

interface JornadaRespuesta {
  readonly doctorId: string;
  readonly dias: DiaRespuesta[];
  readonly minutosSemanales: number;
}

describe('Horarios laborales y excepciones (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;

  const ids: Record<string, string> = {};
  let doctorA: string;
  let doctorB: string;

  let sesionAdmin: Sesion;
  let sesionRecepcion: Sesion;
  let sesionDoctorA: Sesion;
  let sesionDoctorB: Sesion;
  let sesionSinPerfil: Sesion;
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

    await verificarEsquemaDeHorarios();
    await limpiar();

    const passwordHash = await argon2.hash(PASSWORD, PARAMETROS_ARGON2ID);
    const cuentas: Array<[string, RolUsuario]> = [
      [EMAIL_ADMIN, RolUsuario.SUPERADMIN],
      [EMAIL_RECEPCION, RolUsuario.RECEPCIONISTA],
      [EMAIL_ODONTOLOGO_A, RolUsuario.ODONTOLOGO],
      [EMAIL_ODONTOLOGO_B, RolUsuario.ODONTOLOGO],
      [EMAIL_SIN_PERFIL, RolUsuario.ODONTOLOGO],
      [EMAIL_PACIENTE, RolUsuario.PACIENTE],
    ];

    for (const [email, rol] of cuentas) {
      const usuario = await prisma.usuario.create({
        data: { email, passwordHash, rol },
      });
      ids[email] = usuario.id;
    }

    const dA = await prisma.doctor.create({
      data: {
        usuarioId: ids[EMAIL_ODONTOLOGO_A],
        especialidad: 'ODONTOLOGIA_GENERAL',
        numeroColegiatura: 'HOR-1111',
      },
    });
    doctorA = dA.id;

    const dB = await prisma.doctor.create({
      data: {
        usuarioId: ids[EMAIL_ODONTOLOGO_B],
        especialidad: 'ENDODONCIA',
        numeroColegiatura: 'HOR-2222',
      },
    });
    doctorB = dB.id;

    await prisma.paciente.create({
      data: {
        usuarioId: ids[EMAIL_PACIENTE],
        responsableUsuarioId: ids[EMAIL_PACIENTE],
        nombreCompleto: 'Paciente De Horarios',
        fechaNacimiento: new Date('1991-04-12T00:00:00.000Z'),
        telefonoContacto: null,
      },
    });

    sesionAdmin = await sesionDe(EMAIL_ADMIN);
    sesionRecepcion = await sesionDe(EMAIL_RECEPCION);
    sesionDoctorA = await sesionDe(EMAIL_ODONTOLOGO_A);
    sesionDoctorB = await sesionDe(EMAIL_ODONTOLOGO_B);
    sesionSinPerfil = await sesionDe(EMAIL_SIN_PERFIL);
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
   * Precondicion explicita: si faltara el EXCLUDE, el bloque 7 pasaria a verde
   * reportando que el motor impide el solapamiento cuando nada lo impondria. Es
   * el peor fallo posible de esta suite —un falso verde sobre su afirmacion mas
   * fuerte—, asi que se comprueba antes de ejecutar nada.
   *
   * Se consulta `pg_constraint` y no `pg_indexes`: a diferencia de un
   * `@@unique`, una restriccion EXCLUDE SI es una table constraint y aparece
   * con `contype = 'x'`.
   */
  async function verificarEsquemaDeHorarios(): Promise<void> {
    const restricciones = await prisma.$queryRaw<
      Array<{ conname: string; definicion: string }>
    >`
      SELECT conname, pg_get_constraintdef(oid) AS definicion
        FROM pg_constraint
       WHERE conrelid = 'horarios_laborales'::regclass
    `;

    const exclude = restricciones.find(
      (r) => r.conname === 'excl_horarios_doctor_sin_solapamiento',
    );
    if (exclude === undefined) {
      throw new Error(
        'ABORTADO: falta excl_horarios_doctor_sin_solapamiento en ' +
          'horarios_laborales. Sin el, el solapamiento de bandas no esta ' +
          'impuesto por el motor y esta suite no puede verificarlo.',
      );
    }
    if (!exclude.definicion.includes('int4range')) {
      throw new Error(
        'ABORTADO: el EXCLUDE de horarios no usa int4range. La semantica ' +
          'semiabierta de las bandas depende de ello.',
      );
    }

    const rejilla = restricciones.find(
      (r) => r.conname === 'chk_banda_alineada_a_rejilla',
    );
    if (rejilla === undefined) {
      throw new Error(
        'ABORTADO: falta chk_banda_alineada_a_rejilla. Sin el, RN-01 solo ' +
          'estaria impuesta en la aplicacion.',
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

    // Orden inverso a las dependencias: lo que referencia, antes de lo
    // referenciado. Las excepciones apuntan a doctor y a usuario, asi que caen
    // primero.
    await prisma.excepcionHorario.deleteMany({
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

  const conSesion = (sesion: Sesion): string =>
    `${COOKIE_SESION}=${sesion.cookieSesion}; ${COOKIE_CSRF}=${sesion.csrf}`;

  const getCon = (sesion: Sesion, ruta: string): request.Test =>
    request(app.getHttpServer()).get(ruta).set('Cookie', conSesion(sesion));

  const putCon = (
    sesion: Sesion,
    ruta: string,
    cuerpo: Record<string, unknown>,
  ): request.Test =>
    request(app.getHttpServer())
      .put(ruta)
      .set('Cookie', conSesion(sesion))
      .set('x-csrf-token', sesion.csrf)
      .send(cuerpo);

  const postCon = (
    sesion: Sesion,
    ruta: string,
    cuerpo: Record<string, unknown>,
  ): request.Test =>
    request(app.getHttpServer())
      .post(ruta)
      .set('Cookie', conSesion(sesion))
      .set('x-csrf-token', sesion.csrf)
      .send(cuerpo);

  const deleteCon = (sesion: Sesion, ruta: string): request.Test =>
    request(app.getHttpServer())
      .delete(ruta)
      .set('Cookie', conSesion(sesion))
      .set('x-csrf-token', sesion.csrf);

  const bandasDe = (cuerpo: JornadaRespuesta, dia: string): BandaRespuesta[] =>
    cuerpo.dias.find((d) => d.dia === dia)?.bandas ?? [];

  // ------------------------------------------------------------------
  describe('1. Definicion de la jornada (PUT /horarios/:doctorId)', () => {
    it('el odontologo define su jornada tipica de RN-02 y recibe 200', async () => {
      const respuesta = await putCon(sesionDoctorA, `/horarios/${doctorA}`, {
        bandas: jornadaTipica(),
      }).expect(200);

      const cuerpo = respuesta.body as JornadaRespuesta;

      expect(cuerpo.doctorId).toBe(doctorA);
      // 5 dias x (3 h + 7 h) = 50 h = 3000 min.
      expect(cuerpo.minutosSemanales).toBe(3000);
      expect(bandasDe(cuerpo, 'LUNES')).toEqual([
        { horaInicio: '09:00', horaFin: '12:00' },
        { horaInicio: '13:00', horaFin: '20:00' },
      ]);
    });

    it('la respuesta trae los SIETE dias, con el fin de semana vacio', async () => {
      // Devolver solo los laborables obligaria al cliente a reconstruir la
      // semana y a decidir por su cuenta en que orden van los dias.
      const respuesta = await getCon(
        sesionDoctorA,
        `/horarios/${doctorA}`,
      ).expect(200);
      const cuerpo = respuesta.body as JornadaRespuesta;

      expect(cuerpo.dias).toHaveLength(7);
      expect(cuerpo.dias[0].dia).toBe('LUNES');
      expect(bandasDe(cuerpo, 'SABADO')).toEqual([]);
      expect(bandasDe(cuerpo, 'DOMINGO')).toEqual([]);
    });

    it('el sabado se configura por profesional, como pide RN-02', async () => {
      await putCon(sesionDoctorB, `/horarios/${doctorB}`, {
        bandas: [{ dia: 'SABADO', horaInicio: '09:00', horaFin: '13:00' }],
      }).expect(200);

      const respuesta = await getCon(
        sesionDoctorB,
        `/horarios/${doctorB}`,
      ).expect(200);
      const cuerpo = respuesta.body as JornadaRespuesta;

      expect(bandasDe(cuerpo, 'SABADO')).toEqual([
        { horaInicio: '09:00', horaFin: '13:00' },
      ]);
      // Y el de A sigue sin sabado: las jornadas son independientes.
      expect(cuerpo.minutosSemanales).toBe(240);
    });

    it('ordena las bandas aunque lleguen desordenadas', async () => {
      const respuesta = await putCon(sesionDoctorB, `/horarios/${doctorB}`, {
        bandas: [
          { dia: 'SABADO', horaInicio: '15:00', horaFin: '18:00' },
          { dia: 'SABADO', horaInicio: '09:00', horaFin: '13:00' },
        ],
      }).expect(200);

      expect(
        bandasDe(respuesta.body as JornadaRespuesta, 'SABADO').map(
          (b) => b.horaInicio,
        ),
      ).toEqual(['09:00', '15:00']);
    });
  });

  // ------------------------------------------------------------------
  describe('2. El reemplazo es completo, atomico e idempotente', () => {
    it('enviar la MISMA jornada dos veces no duplica filas', async () => {
      await putCon(sesionDoctorA, `/horarios/${doctorA}`, {
        bandas: jornadaTipica(),
      }).expect(200);
      await putCon(sesionDoctorA, `/horarios/${doctorA}`, {
        bandas: jornadaTipica(),
      }).expect(200);

      // La garantia se comprueba en la BASE y no en la respuesta: un PUT que
      // insertara sin borrar devolveria una jornada aparentemente correcta
      // mientras la tabla acumula duplicados.
      const filas = await prisma.horarioLaboral.count({
        where: { doctorId: doctorA },
      });
      expect(filas).toBe(10);
    });

    it('el reemplazo RETIRA lo que no viene en el cuerpo', async () => {
      await putCon(sesionDoctorA, `/horarios/${doctorA}`, {
        bandas: [{ dia: 'LUNES', horaInicio: '09:00', horaFin: '12:00' }],
      }).expect(200);

      const respuesta = await getCon(
        sesionDoctorA,
        `/horarios/${doctorA}`,
      ).expect(200);
      const cuerpo = respuesta.body as JornadaRespuesta;

      expect(bandasDe(cuerpo, 'MARTES')).toEqual([]);
      expect(cuerpo.minutosSemanales).toBe(180);
    });

    it('un reemplazo RECHAZADO no deja al profesional sin jornada', async () => {
      // ESTE ES EL FALLO QUE MOTIVO LA TRANSACCION. Sin ella, el borrado de las
      // bandas anteriores se confirmaria y el error posterior dejaria al doctor
      // con la agenda vacia — y nadie se enteraria hasta que un paciente no
      // encontrara huecos.
      await putCon(sesionDoctorA, `/horarios/${doctorA}`, {
        bandas: jornadaTipica(),
      }).expect(200);

      await putCon(sesionDoctorA, `/horarios/${doctorA}`, {
        bandas: [
          { dia: 'LUNES', horaInicio: '09:00', horaFin: '12:00' },
          { dia: 'LUNES', horaInicio: '11:00', horaFin: '14:00' },
        ],
      }).expect(409);

      const filas = await prisma.horarioLaboral.count({
        where: { doctorId: doctorA },
      });
      expect(filas).toBe(10);
    });

    it('una lista vacia borra la jornada: el profesional no atiende', async () => {
      const respuesta = await putCon(sesionAdmin, `/horarios/${doctorA}`, {
        bandas: [],
      }).expect(200);

      expect((respuesta.body as JornadaRespuesta).minutosSemanales).toBe(0);
      expect(
        await prisma.horarioLaboral.count({ where: { doctorId: doctorA } }),
      ).toBe(0);

      // Se restituye para los bloques siguientes.
      await putCon(sesionAdmin, `/horarios/${doctorA}`, {
        bandas: jornadaTipica(),
      }).expect(200);
    });
  });

  // ------------------------------------------------------------------
  describe('3. RN-01: la rejilla de 30 minutos y la validez del tramo', () => {
    it('rechaza con 400 una banda que empieza a las 09:15', async () => {
      // Produciria huecos que el generador nunca propone —solo oferta :00 y
      // :30— y los primeros quince minutos quedarian invisibles sin error.
      await putCon(sesionDoctorA, `/horarios/${doctorA}`, {
        bandas: [{ dia: 'LUNES', horaInicio: '09:15', horaFin: '12:00' }],
      }).expect(400);
    });

    it('rechaza con 400 un tramo invertido o de duracion cero', async () => {
      await putCon(sesionDoctorA, `/horarios/${doctorA}`, {
        bandas: [{ dia: 'LUNES', horaInicio: '14:00', horaFin: '09:00' }],
      }).expect(400);

      await putCon(sesionDoctorA, `/horarios/${doctorA}`, {
        bandas: [{ dia: 'LUNES', horaInicio: '09:00', horaFin: '09:00' }],
      }).expect(400);
    });

    it('admite 24:00 como cierre de jornada', async () => {
      // 1440 es la medianoche del dia siguiente: la unica forma de expresar un
      // turno que termina a las 24:00 con limite superior exclusivo.
      await putCon(sesionDoctorB, `/horarios/${doctorB}`, {
        bandas: [{ dia: 'VIERNES', horaInicio: '20:00', horaFin: '24:00' }],
      }).expect(200);
    });

    it('acepta dos tramos CONTIGUOS: el fin es exclusivo', async () => {
      // 09:00-12:00 y 12:00-20:00 no se solapan. Con limites cerrados
      // compartirian su frontera y una jornada valida seria irrepresentable.
      const respuesta = await putCon(sesionDoctorB, `/horarios/${doctorB}`, {
        bandas: [
          { dia: 'JUEVES', horaInicio: '09:00', horaFin: '12:00' },
          { dia: 'JUEVES', horaInicio: '12:00', horaFin: '20:00' },
        ],
      }).expect(200);

      expect(
        bandasDe(respuesta.body as JornadaRespuesta, 'JUEVES'),
      ).toHaveLength(2);
    });

    it('rechaza con 400 un dia que no existe', async () => {
      await putCon(sesionDoctorA, `/horarios/${doctorA}`, {
        bandas: [{ dia: 'LUNARES', horaInicio: '09:00', horaFin: '12:00' }],
      }).expect(400);
    });

    it('rechaza con 400 propiedades no declaradas en el DTO', async () => {
      await putCon(sesionDoctorA, `/horarios/${doctorA}`, {
        bandas: [],
        doctorId: doctorB,
      }).expect(400);
    });
  });

  // ------------------------------------------------------------------
  describe('4. El solapamiento se rechaza con 409 y mensaje generico', () => {
    it('devuelve 409 con traceId y SIN el detalle del cruce', async () => {
      // EL DETALLE NO LLEGA AL CLIENTE, y conviene tenerlo fijado por una
      // prueba. `BandasSolapadasError` nombra el dia y las dos bandas, pero
      // extiende `ConflictoDeEstadoError`, y AllExceptionsFilter sustituye el
      // mensaje de esa categoria por uno generico a proposito: solo 403
      // (OperacionNoPermitidaError) y 503 pasan el texto del dominio.
      //
      // El detalle vive en el log del servidor, localizable por `traceId`, que
      // es el contrato que documenta `domain.error.ts`. Que el mensaje nombre
      // las bandas sirve para diagnosticar, no para que el usuario lo lea — y
      // la prueba que SI verifica ese texto es la del dominio
      // (`horarios.domain.spec.ts`), donde el error se inspecciona directo.
      const respuesta = await putCon(sesionDoctorA, `/horarios/${doctorA}`, {
        bandas: [
          { dia: 'MIERCOLES', horaInicio: '09:00', horaFin: '12:00' },
          { dia: 'MIERCOLES', horaInicio: '11:00', horaFin: '14:00' },
        ],
      }).expect(409);

      const cuerpo = respuesta.body as { traceId?: string; message?: string };

      expect(cuerpo.traceId).toBeDefined();
      // Sin fuga del detalle interno.
      expect(JSON.stringify(cuerpo)).not.toContain('09:00-12:00');
    });

    it('la MISMA banda en dias distintos NO colisiona', async () => {
      await putCon(sesionDoctorA, `/horarios/${doctorA}`, {
        bandas: jornadaTipica(),
      }).expect(200);
    });
  });

  // ------------------------------------------------------------------
  describe('5. Permisos: la jornada es del profesional, las excepciones de la clinica', () => {
    it('un odontologo NO puede reescribir la jornada de un colega: 403', async () => {
      // 403 y no 404 porque acaba de poder leerla: ocultarsela no ocultaria
      // nada y seria incoherente.
      await putCon(sesionDoctorB, `/horarios/${doctorA}`, {
        bandas: [],
      }).expect(403);

      // Y la jornada sigue intacta: el 403 no fue solo cosmetico.
      expect(
        await prisma.horarioLaboral.count({ where: { doctorId: doctorA } }),
      ).toBe(10);
    });

    it('RECEPCION no puede reescribir ninguna jornada semanal: 403', async () => {
      // RN-02: la jornada es la disponibilidad laboral del profesional, no un
      // dato operativo del dia. Que recepcion pudiera reescribirla permitiria
      // asignarle turnos sin su consentimiento.
      await putCon(sesionRecepcion, `/horarios/${doctorA}`, {
        bandas: [],
      }).expect(403);
    });

    it('el SUPERADMIN si puede, sobre cualquier profesional', async () => {
      await putCon(sesionAdmin, `/horarios/${doctorA}`, {
        bandas: jornadaTipica(),
      }).expect(200);
    });

    it('RECEPCION si puede LEER cualquier jornada', async () => {
      await getCon(sesionRecepcion, `/horarios/${doctorA}`).expect(200);
    });

    it('un PACIENTE no accede a la configuracion laboral: 403', async () => {
      // Lo detiene RolesGuard antes de tocar la base, asi que el 403 no revela
      // si ese doctor existe. Los huecos ofertables al paciente son otra cosa y
      // viven en el modulo de disponibilidad.
      await getCon(sesionPaciente, `/horarios/${doctorA}`).expect(403);
      await putCon(sesionPaciente, `/horarios/${doctorA}`, {
        bandas: [],
      }).expect(403);
    });

    it('sin token no se llega a ningun endpoint: 401', async () => {
      await request(app.getHttpServer())
        .get(`/horarios/${doctorA}`)
        .expect(401);
    });

    it('un PUT sin cabecera CSRF se rechaza: 403', async () => {
      await request(app.getHttpServer())
        .put(`/horarios/${doctorA}`)
        .set('Cookie', conSesion(sesionDoctorA))
        .send({ bandas: [] })
        .expect(403);
    });
  });

  // ------------------------------------------------------------------
  describe('6. mi-jornada: el doctor se resuelve desde el token', () => {
    it('devuelve la jornada del titular sin que el id viaje en la ruta', async () => {
      const respuesta = await getCon(
        sesionDoctorA,
        '/horarios/mi-jornada',
      ).expect(200);
      const cuerpo = respuesta.body as JornadaRespuesta;

      // El doctorId sale del perfil resuelto, no del usuarioId del token: son
      // identificadores de tablas distintas y confundirlos devolveria un dato
      // falso.
      expect(cuerpo.doctorId).toBe(doctorA);
      expect(cuerpo.doctorId).not.toBe(ids[EMAIL_ODONTOLOGO_A]);
      expect(cuerpo.minutosSemanales).toBe(3000);
    });

    it("'mi-jornada' no se interpreta como un identificador", async () => {
      // La ruta esta declarada ANTES de :doctorId. Si no lo estuviera,
      // ParseUUIDPipe responderia 400 a un endpoint perfectamente valido.
      const respuesta = await getCon(sesionDoctorA, '/horarios/mi-jornada');
      expect(respuesta.status).not.toBe(400);
    });

    it('una cuenta ODONTOLOGO sin perfil recibe 409, no 500', async () => {
      // La distincion ROL / PERFIL: no es un error del sistema, es un paso
      // administrativo que falta, y el mensaje tiene que decirlo.
      const respuesta = await getCon(
        sesionSinPerfil,
        '/horarios/mi-jornada',
      ).expect(409);

      // Mensaje generico, como todo ConflictoDeEstadoError: el detalle —que falta
      // el perfil de doctor— va al log con traceId. Lo que la prueba fija es que
      // la distincion ROL / PERFIL produce 409 y no 500: no es un fallo del
      // sistema, es un paso administrativo que falta.
      expect((respuesta.body as { traceId?: string }).traceId).toBeDefined();
    });

    it('recepcion no tiene jornada propia: 403', async () => {
      await getCon(sesionRecepcion, '/horarios/mi-jornada').expect(403);
    });
  });

  // ------------------------------------------------------------------
  describe('7. El motor es la red de seguridad, no la aplicacion', () => {
    it('el EXCLUDE rechaza una banda solapada insertada por SQL directo', async () => {
      // Se salta TODA la validacion de dominio y del DTO. Si esto pasara, la
      // garantia de no solapamiento dependeria solo de que nadie escriba en la
      // tabla por otra via — y una carga de datos o un script de migracion lo
      // harian.
      const existente = await prisma.horarioLaboral.findFirst({
        where: { doctorId: doctorA, diaSemana: 'LUNES' },
      });
      expect(existente).not.toBeNull();

      await expect(
        prisma.$executeRawUnsafe(
          `INSERT INTO "horarios_laborales" ("doctor_id", "dia_semana", "minuto_inicio", "minuto_fin")
           VALUES ($1::uuid, 'LUNES', 630, 750)`,
          doctorA,
        ),
      ).rejects.toThrow(/23P01|solapamiento/iu);
    });

    it('el CHECK rechaza una banda fuera de la rejilla por SQL directo', async () => {
      await expect(
        prisma.$executeRawUnsafe(
          `INSERT INTO "horarios_laborales" ("doctor_id", "dia_semana", "minuto_inicio", "minuto_fin")
           VALUES ($1::uuid, 'DOMINGO', 555, 720)`,
          doctorA,
        ),
      ).rejects.toThrow(/23514|chk_banda_alineada_a_rejilla/iu);
    });

    it('dos bandas contiguas SI se admiten en el motor', async () => {
      // El `'[)'` del int4range hace que 20:00-22:00 y 22:00-24:00 no se
      // solapen. Si el EXCLUDE usara limites cerrados, esto fallaria y una
      // jornada valida seria irrepresentable.
      await prisma.$executeRawUnsafe(
        `INSERT INTO "horarios_laborales" ("doctor_id", "dia_semana", "minuto_inicio", "minuto_fin")
         VALUES ($1::uuid, 'DOMINGO', 1200, 1320), ($1::uuid, 'DOMINGO', 1320, 1440)`,
        doctorA,
      );

      expect(
        await prisma.horarioLaboral.count({
          where: { doctorId: doctorA, diaSemana: 'DOMINGO' },
        }),
      ).toBe(2);

      await prisma.horarioLaboral.deleteMany({
        where: { doctorId: doctorA, diaSemana: 'DOMINGO' },
      });
    });
  });

  // ------------------------------------------------------------------
  describe('8. Excepciones de calendario (RN-02)', () => {
    let excepcionDeCierre: string;

    it('RECEPCION cierra el dia completo de un profesional: 201', async () => {
      // LA ASIMETRIA DELIBERADA. Recepcion no puede tocar la jornada semanal
      // (bloque 5) pero SI cerrar un dia concreto, porque el caso real es el
      // odontologo que avisa por telefono de que esta enfermo y no va a entrar
      // al sistema. Sin esto, su agenda seguiria ofertandose.
      const respuesta = await postCon(sesionRecepcion, '/excepciones-horario', {
        doctorId: doctorA,
        fecha: '2026-12-25',
        disponible: false,
        motivo: 'Feriado de Navidad',
      }).expect(201);

      excepcionDeCierre = respuesta.body.id as string;

      expect(respuesta.body.diaCompleto).toBe(true);
      expect(respuesta.body.disponible).toBe(false);
      expect(respuesta.body.horaInicio).toBeNull();
      expect(respuesta.body.horaFin).toBeNull();
      // La fecha no se desplaza: la columna es DATE y se guarda a medianoche
      // UTC justamente para eso.
      expect(respuesta.body.fecha).toBe('2026-12-25');
    });

    it('registra quien la creo, tomandolo del token y no del cuerpo', async () => {
      const fila = await prisma.excepcionHorario.findUnique({
        where: { id: excepcionDeCierre },
      });

      expect(fila?.registradoPor).toBe(ids[EMAIL_RECEPCION]);
    });

    it('una APERTURA extraordinaria exige tramo: 400 sin el', async () => {
      // Asimetria a proposito: un cierre sin tramo cierra el dia, pero una
      // apertura sin tramo abriria de 00:00 a 24:00 y no expresa nada util.
      const respuesta = await postCon(sesionDoctorA, '/excepciones-horario', {
        doctorId: doctorA,
        fecha: '2026-11-07',
        disponible: true,
      }).expect(400);

      // 400 y mensaje generico: AperturaSinTramoError extiende ValorInvalidoError.
      // El texto que explica la asimetria vive en el log y en la prueba de
      // dominio, no en la respuesta HTTP.
      expect((respuesta.body as { traceId?: string }).traceId).toBeDefined();
    });

    it('una APERTURA con tramo se acepta: 201', async () => {
      const respuesta = await postCon(sesionDoctorA, '/excepciones-horario', {
        doctorId: doctorA,
        fecha: '2026-11-07',
        disponible: true,
        horaInicio: '09:00',
        horaFin: '13:00',
        motivo: 'Sabado de refuerzo',
      }).expect(201);

      expect(respuesta.body.diaCompleto).toBe(false);
      expect(respuesta.body.horaInicio).toBe('09:00');
      expect(respuesta.body.horaFin).toBe('13:00');
    });

    it('un cierre PARCIAL no obliga a borrar la banda semanal', async () => {
      const respuesta = await postCon(sesionDoctorA, '/excepciones-horario', {
        doctorId: doctorA,
        fecha: '2026-11-10',
        disponible: false,
        horaInicio: '13:00',
        horaFin: '20:00',
        motivo: 'Congreso por la tarde',
      }).expect(201);

      expect(respuesta.body.diaCompleto).toBe(false);
      // Y la jornada del martes sigue entera: la excepcion se aplica SOBRE
      // ella, no la sustituye.
      const jornada = await getCon(
        sesionDoctorA,
        `/horarios/${doctorA}`,
      ).expect(200);
      expect(bandasDe(jornada.body as JornadaRespuesta, 'MARTES')).toHaveLength(
        2,
      );
    });

    it('una sola hora se rechaza: 400', async () => {
      // CHECK chk_excepcion_tramo_completo. Una hora suelta no describe ningun
      // intervalo, y el DTO lo corta antes de que el motor devuelva un 23514.
      await postCon(sesionDoctorA, '/excepciones-horario', {
        doctorId: doctorA,
        fecha: '2026-11-11',
        disponible: false,
        horaInicio: '13:00',
      }).expect(400);
    });

    it('rechaza con 400 una fecha mal formada y una hora fuera de rejilla', async () => {
      await postCon(sesionDoctorA, '/excepciones-horario', {
        doctorId: doctorA,
        fecha: '25-12-2026',
        disponible: false,
      }).expect(400);

      await postCon(sesionDoctorA, '/excepciones-horario', {
        doctorId: doctorA,
        fecha: '2026-11-12',
        disponible: false,
        horaInicio: '13:15',
        horaFin: '20:00',
      }).expect(400);
    });

    it('un odontologo NO gestiona las excepciones de un colega: 403', async () => {
      await postCon(sesionDoctorB, '/excepciones-horario', {
        doctorId: doctorA,
        fecha: '2026-12-26',
        disponible: false,
      }).expect(403);
    });

    it('un doctor inexistente da 404', async () => {
      await postCon(sesionAdmin, '/excepciones-horario', {
        doctorId: UUID_INEXISTENTE,
        fecha: '2026-12-27',
        disponible: false,
      }).expect(404);
    });

    it('un PACIENTE no registra excepciones: 403', async () => {
      await postCon(sesionPaciente, '/excepciones-horario', {
        doctorId: doctorA,
        fecha: '2026-12-28',
        disponible: false,
      }).expect(403);
    });
  });

  // ------------------------------------------------------------------
  describe('9. Listado de excepciones: la ventana es obligatoria', () => {
    it('devuelve las de la ventana, ordenadas por fecha', async () => {
      const respuesta = await getCon(
        sesionRecepcion,
        `/excepciones-horario?doctorId=${doctorA}&desde=2026-11-01&hasta=2026-12-31`,
      ).expect(200);

      const fechas = (respuesta.body as Array<{ fecha: string }>).map(
        (e) => e.fecha,
      );

      expect(fechas).toEqual([...fechas].sort());
      expect(fechas).toContain('2026-11-07');
      expect(fechas).toContain('2026-12-25');
    });

    it('la ventana es inclusiva en los dos extremos', async () => {
      // `lte` y no `lt`: consultar un solo dia —desde = hasta— tiene que
      // devolver ese dia.
      const respuesta = await getCon(
        sesionRecepcion,
        `/excepciones-horario?doctorId=${doctorA}&desde=2026-12-25&hasta=2026-12-25`,
      ).expect(200);

      expect(respuesta.body).toHaveLength(1);
    });

    it('excluye lo que cae fuera de la ventana', async () => {
      const respuesta = await getCon(
        sesionRecepcion,
        `/excepciones-horario?doctorId=${doctorA}&desde=2026-01-01&hasta=2026-01-31`,
      ).expect(200);

      expect(respuesta.body).toHaveLength(0);
    });

    it('sin ventana se rechaza con 400', async () => {
      // Un listado sin acotar crecería sin limite con los anos y devolveria
      // vacaciones de hace tres ejercicios a quien mira la semana que viene.
      await getCon(
        sesionRecepcion,
        `/excepciones-horario?doctorId=${doctorA}`,
      ).expect(400);
    });

    it('una ventana invertida se rechaza con 400', async () => {
      await getCon(
        sesionRecepcion,
        `/excepciones-horario?doctorId=${doctorA}&desde=2026-12-31&hasta=2026-01-01`,
      ).expect(400);
    });

    it('una ventana de mas de un ano se rechaza con 400', async () => {
      await getCon(
        sesionRecepcion,
        `/excepciones-horario?doctorId=${doctorA}&desde=2026-01-01&hasta=2028-01-01`,
      ).expect(400);
    });

    it('un PACIENTE no lista excepciones: 403', async () => {
      await getCon(
        sesionPaciente,
        `/excepciones-horario?doctorId=${doctorA}&desde=2026-11-01&hasta=2026-11-30`,
      ).expect(403);
    });
  });

  // ------------------------------------------------------------------
  describe('10. Retirada de excepciones (DELETE)', () => {
    it('recepcion retira una excepcion y recibe 204', async () => {
      const creada = await postCon(sesionRecepcion, '/excepciones-horario', {
        doctorId: doctorB,
        fecha: '2026-11-20',
        disponible: false,
        motivo: 'Se puso por error',
      }).expect(201);

      const id = creada.body.id as string;

      await deleteCon(sesionRecepcion, `/excepciones-horario/${id}`).expect(
        204,
      );

      // BORRADO FISICO, no logico: nada apunta a una excepcion con ON DELETE
      // RESTRICT, y retirar un cierre puesto por error debe devolver la agenda
      // a su estado anterior, no dejar una fila inactiva.
      expect(
        await prisma.excepcionHorario.findUnique({ where: { id } }),
      ).toBeNull();
    });

    it('un odontologo NO retira la excepcion de un colega: 403', async () => {
      const creada = await postCon(sesionDoctorA, '/excepciones-horario', {
        doctorId: doctorA,
        fecha: '2026-11-21',
        disponible: false,
      }).expect(201);

      await deleteCon(
        sesionDoctorB,
        `/excepciones-horario/${creada.body.id as string}`,
      ).expect(403);

      // Sigue ahi: el 403 no fue cosmetico.
      expect(
        await prisma.excepcionHorario.findUnique({
          where: { id: creada.body.id as string },
        }),
      ).not.toBeNull();
    });

    it('una excepcion inexistente da 404', async () => {
      await deleteCon(
        sesionAdmin,
        `/excepciones-horario/${UUID_INEXISTENTE}`,
      ).expect(404);
    });

    it('un identificador que no es UUID v4 da 400', async () => {
      await deleteCon(sesionAdmin, '/excepciones-horario/no-es-uuid').expect(
        400,
      );
    });

    it('un DELETE sin cabecera CSRF se rechaza: 403', async () => {
      await request(app.getHttpServer())
        .delete(`/excepciones-horario/${UUID_INEXISTENTE}`)
        .set('Cookie', conSesion(sesionAdmin))
        .expect(403);
    });
  });

  // ------------------------------------------------------------------
  describe('11. Aislamiento entre profesionales', () => {
    it('la jornada de un doctor no contamina la del otro', async () => {
      const a = await getCon(sesionAdmin, `/horarios/${doctorA}`).expect(200);
      const b = await getCon(sesionAdmin, `/horarios/${doctorB}`).expect(200);

      // Tres odontologos independientes comparten consultorio pero no agenda.
      expect((a.body as JornadaRespuesta).minutosSemanales).not.toBe(
        (b.body as JornadaRespuesta).minutosSemanales,
      );
    });

    it('un doctor inexistente da 404 al consultar su jornada', async () => {
      // Y no 200 con una semana vacia: quien lo llamara concluiria que ese
      // profesional existe y no atiende.
      await getCon(sesionAdmin, `/horarios/${UUID_INEXISTENTE}`).expect(404);
    });

    it('las excepciones de un doctor no aparecen en el listado del otro', async () => {
      const respuesta = await getCon(
        sesionAdmin,
        `/excepciones-horario?doctorId=${doctorB}&desde=2026-12-01&hasta=2026-12-31`,
      ).expect(200);

      expect(respuesta.body).toHaveLength(0);
    });
  });
});
