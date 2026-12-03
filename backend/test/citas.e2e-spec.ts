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
 * Pruebas E2E del modulo de Citas.
 *
 * El bloque 2 es la prueba de fuego del proyecto: verifica POR LA VIA DE LA API
 * que el constraint `excl_citas_doctor_sin_solapamiento` rechaza agendas
 * cruzadas. Hasta esta suite, ese EXCLUDE solo se habia probado ejecutando SQL
 * directo contra el motor; nunca a traves del stack completo
 * —controlador, caso de uso, Prisma— ni comprobando que el rechazo llega al
 * cliente como un 409 de negocio y no como un 500.
 *
 * Los tres comportamientos que se prueban por separado, porque el constraint
 * tiene tres propiedades distintas:
 *
 *   1. Solapamiento real           -> rechazo (el EXCLUDE actua)
 *   2. Limites '[)'                -> aceptacion de franjas que se tocan
 *   3. WHERE estado <> 'CANCELADA' -> cancelar libera el hueco
 *
 * Igual que las otras suites, se neutraliza el almacen del throttler; el rate
 * limiting queda fuera de cobertura como hueco conocido.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.cit.admin@duodent.test';
const EMAIL_RECEPCION = 'e2e.cit.recepcion@duodent.test';
const EMAIL_ODONTOLOGO = 'e2e.cit.odontologo@duodent.test';
const EMAIL_ODONTOLOGO_B = 'e2e.cit.odontologo.b@duodent.test';
const EMAIL_PACIENTE = 'e2e.cit.paciente@duodent.test';
const EMAILS = [
  EMAIL_ADMIN,
  EMAIL_RECEPCION,
  EMAIL_ODONTOLOGO,
  EMAIL_ODONTOLOGO_B,
  EMAIL_PACIENTE,
];

const COOKIE_SESION = 'duodent_session';
const COOKIE_CSRF = 'csrf_token';

/** Franja base de trabajo, en UTC y en el futuro para no chocar con datos reales. */
const DIA = '2026-11-02';

/** Marca las sesiones de triaje que crea esta suite, para poder limpiarlas. */
const MODELO_TRIAJE_DE_ESTA_SUITE = 'modelo-e2e-citas';
const h = (hora: string): string => `${DIA}T${hora}:00.000Z`;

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

describe('Citas (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;

  const ids: Record<string, string> = {};
  let doctorA: string;
  let doctorB: string;
  let pacienteId: string;
  let tipoTratamientoId: string;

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
      [EMAIL_ODONTOLOGO_B, RolUsuario.ODONTOLOGO],
      [EMAIL_PACIENTE, RolUsuario.PACIENTE],
    ];

    for (const [email, rol] of cuentas) {
      const usuario = await prisma.usuario.create({
        data: { email, passwordHash, rol },
      });
      ids[email] = usuario.id;
    }

    // Perfiles: una cita referencia doctor, paciente y tipo de tratamiento, las
    // tres con ON DELETE RESTRICT. Sin ellos no hay cita posible.
    const dA = await prisma.doctor.create({
      data: {
        usuarioId: ids[EMAIL_ODONTOLOGO],
        especialidad: 'ENDODONCIA',
        numeroColegiatura: 'CIT-1111',
      },
    });
    doctorA = dA.id;

    const dB = await prisma.doctor.create({
      data: {
        usuarioId: ids[EMAIL_ODONTOLOGO_B],
        especialidad: 'ORTODONCIA',
        numeroColegiatura: 'CIT-2222',
      },
    });
    doctorB = dB.id;

    const pac = await prisma.paciente.create({
      data: {
        usuarioId: ids[EMAIL_PACIENTE],
        responsableUsuarioId: ids[EMAIL_PACIENTE],
        nombreCompleto: 'Paciente De Citas',
        fechaNacimiento: new Date('1990-05-20T00:00:00.000Z'),
        telefonoContacto: null,
      },
    });
    pacienteId = pac.id;

    // El tipo de tratamiento se crea POR LA API, no con prisma.create.
    //
    // Antes esta suite se lo fabricaba directamente en la base porque el modulo
    // de catalogo no existia todavia. El atajo tenia un coste que no se veia:
    // la fixture podia contener cualquier cosa —una duracion de cero, un nombre
    // vacio, un precio negativo— y las pruebas de Citas seguian en verde sobre
    // datos que la aplicacion real jamas habria aceptado. Creandolo por
    // /tipos-tratamiento, la fixture pasa por los mismos value objects,
    // validaciones y reglas de rol que un cliente de produccion.
    //
    // El alta la hace el ODONTOLOGO dueño del catalogo: el endpoint no acepta
    // `doctorId`, lo resuelve desde el token. Por eso el tratamiento sale
    // necesariamente en el catalogo de doctorA.
    const sesionDoctorA = await sesionDe(EMAIL_ODONTOLOGO);
    tipoTratamientoId = await altaDeTratamiento(sesionDoctorA, {
      nombre: 'Consulta de control',
      precioBase: '150.00',
      duracionMinutos: 60,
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

  /**
   * Orden obligatorio por las FK, todas ON DELETE RESTRICT:
   * citas -> tipos_tratamiento -> doctores/pacientes -> usuarios.
   */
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
          { creadoPor: { in: idsUsuarios } },
        ],
      },
    });
    /*
      Los triajes de esta suite, DESPUES de las citas que los referencian (FK
      RESTRICT). `triaje_sesiones` es append-only por trigger: se desactiva solo
      para esta limpieza y se reactiva en el `finally`, o el bloque de
      inmutabilidad de otras suites pasaria por casualidad.
    */
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "triaje_sesiones" DISABLE TRIGGER USER',
    );
    try {
      await prisma.triajeSesion.deleteMany({
        where: { modelo: MODELO_TRIAJE_DE_ESTA_SUITE },
      });
    } finally {
      await prisma.$executeRawUnsafe(
        'ALTER TABLE "triaje_sesiones" ENABLE TRIGGER USER',
      );
    }
    await prisma.tipoTratamiento.deleteMany({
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
      .send({ email, password: PASSWORD })
      .expect(200);

    return {
      cookieSesion: leerCookie(cabecerasDe(login), COOKIE_SESION) as string,
      csrf,
    };
  }

  /**
   * Da de alta un tratamiento en el catalogo del odontologo de la sesion.
   *
   * El `.expect(201)` no es decorativo: si el alta fallara, la suite se detiene
   * aqui con el error real del catalogo a la vista, en vez de arrastrar un
   * `tipoTratamientoId` indefinido hasta un 400 incomprensible al agendar.
   */
  async function altaDeTratamiento(
    sesion: Sesion,
    cuerpo: Record<string, unknown>,
  ): Promise<string> {
    const respuesta = await request(app.getHttpServer())
      .post('/tipos-tratamiento')
      .set('Cookie', [
        `${COOKIE_SESION}=${sesion.cookieSesion}`,
        `${COOKIE_CSRF}=${sesion.csrf}`,
      ])
      .set('x-csrf-token', sesion.csrf)
      .send(cuerpo)
      .expect(201);

    return respuesta.body.id as string;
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

  /** Cuerpo de alta con los ids de los fixtures ya puestos. */
  const cuerpoCita = (
    inicio: string,
    fin: string,
    doctor: string = doctorA,
  ) => ({
    pacienteId,
    doctorId: doctor,
    tipoTratamientoId,
    fechaHoraInicio: inicio,
    fechaHoraFin: fin,
  });

  // ------------------------------------------------------------------
  describe('1. Agendar (POST /citas)', () => {
    it('recepcion agenda una cita y recibe 201 en estado AGENDADA', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(h('09:00'), h('10:00')))
        .expect(201);

      expect(respuesta.body.estado).toBe('AGENDADA');
      expect(respuesta.body.duracionMinutos).toBe(60);
      expect(respuesta.body.ocupaAgenda).toBe(true);
      // creadoPor sale del TOKEN, no del cuerpo: es el rastro de quien ocupo la
      // franja.
      expect(respuesta.body.creadoPor).toBe(ids[EMAIL_RECEPCION]);
    });

    it('un odontologo NO agenda: 403', async () => {
      const odontologo = await sesionDe(EMAIL_ODONTOLOGO);

      // Consulta su agenda, no la compone.
      await como(odontologo)
        .post('/citas')
        .send(cuerpoCita(h('15:00'), h('16:00')))
        .expect(403);
    });

    /*
      POLITICA CAMBIADA EL 2026-09-25. Este test afirmaba que un paciente no
      accedia a NINGUN endpoint de la agenda. Ahora si consulta la suya —el
      Portal del Paciente lo necesita— y lo que hay que demostrar ya no es que
      se le niegue, sino que **solo ve lo suyo**.

      Se conserva la parte que no cambio: sigue sin poder agendar.
    */
    it('un paciente consulta su agenda y NO la de otros', async () => {
      const paciente = await sesionDe(EMAIL_PACIENTE);

      const propia = await como(paciente).get('/citas').expect(200);

      // Todo lo devuelto es suyo. Si el filtro no se impusiera, aqui
      // apareceria la agenda de la clinica entera.
      for (const cita of propia.body.items) {
        expect(cita.pacienteId).toBe(pacienteId);
      }

      /*
        LA COMPROBACION QUE IMPORTA: pedir explicitamente el expediente de otro
        NO cambia el resultado. El `pacienteId` del query string se descarta y
        se impone el del token; si se respetara, bastaria esta URL para leer la
        agenda de cualquier paciente de la clinica.
      */
      const ajena = await como(paciente)
        .get('/citas?pacienteId=99999999-9999-4999-8999-999999999999')
        .expect(200);

      for (const cita of ajena.body.items) {
        expect(cita.pacienteId).toBe(pacienteId);
      }
      expect(ajena.body.total).toBe(propia.body.total);
    });

    /*
      CAMBIO DE CONTRATO DE LA FASE 4.

      Hasta el 2026-10-05 esta prueba afirmaba «un paciente sigue sin poder
      agendar» y esperaba un 403, porque `POST /citas` declaraba
      `@Roles(SUPERADMIN, RECEPCIONISTA)`. Ese 403 era uno de los tres huecos que
      comprometian el titulo de la tesis, y la fase 4 lo cierra a proposito.

      La prueba NO se borra: se reescribe para fijar el contrato nuevo, que es mas
      exigente que el anterior. Antes bastaba comprobar que la puerta estaba
      cerrada; ahora hay que comprobar que, estando abierta, el paciente solo puede
      pasar para si mismo y su cita nace retenida y no firme.

      Se usa un dia DISTINTO de `DIA` porque esta cita ahora SI se crea, y ocuparia
      una franja que otras pruebas de esta suite usan — el EXCLUDE las rechazaria.
    */
    const OTRO_DIA = '2026-11-09';
    const enOtroDia = (hora: string): string => `${OTRO_DIA}T${hora}:00.000Z`;

    it('un paciente SI puede reservar, y su cita nace RESERVADA (RF-07)', async () => {
      const paciente = await sesionDe(EMAIL_PACIENTE);

      const respuesta = await como(paciente)
        .post('/citas')
        .send({
          doctorId: doctorA,
          tipoTratamientoId,
          fechaHoraInicio: enOtroDia('15:00'),
          fechaHoraFin: enOtroDia('16:00'),
        })
        .expect(201);

      // No es una cita firme: es una retencion con plazo (RN-05).
      expect(respuesta.body.estado).toBe('RESERVADA');
      expect(respuesta.body.reservaExpiraEn).not.toBeNull();
      // El expediente se IMPUSO desde el token, sin que el cuerpo lo declarara.
      expect(respuesta.body.pacienteId).toBe(pacienteId);
    });

    it('pero NO puede reservar declarando un expediente ajeno', async () => {
      const paciente = await sesionDe(EMAIL_PACIENTE);

      // `doctorA` es un UUID valido que no es el expediente de este paciente.
      await como(paciente)
        .post('/citas')
        .send({
          pacienteId: doctorA,
          doctorId: doctorA,
          tipoTratamientoId,
          fechaHoraInicio: enOtroDia('17:00'),
          fechaHoraFin: enOtroDia('18:00'),
        })
        .expect(403);
    });

    it('el odontologo sigue sin poder agendar: esa puerta no se abrio', async () => {
      const odontologo = await sesionDe(EMAIL_ODONTOLOGO);

      await como(odontologo)
        .post('/citas')
        .send(cuerpoCita(enOtroDia('19:00'), enOtroDia('20:00')))
        .expect(403);
    });

    it('rechaza con 400 si el fin no es posterior al inicio', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(h('11:00'), h('10:00')))
        .expect(400);
    });

    it('rechaza con 400 una duracion de cero minutos', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // Un rango vacio en tstzrange NO se solapa con nada: una cita de duracion
      // cero burlaria el EXCLUDE por completo. Por eso el VO exige un minimo.
      await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(h('12:00'), h('12:00')))
        .expect(400);
    });

    it('rechaza con 400 una fecha sin zona horaria explicita', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // Sin sufijo, JavaScript la interpreta en la zona del SERVIDOR: la misma
      // peticion agendaria a horas distintas segun donde corra el proceso.
      await como(recepcion)
        .post('/citas')
        .send({
          pacienteId,
          doctorId: doctorA,
          tipoTratamientoId,
          fechaHoraInicio: '2026-11-02T20:00:00',
          fechaHoraFin: '2026-11-02T21:00:00',
        })
        .expect(400);
    });

    it('rechaza con 404 un doctor inexistente (FK)', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await como(recepcion)
        .post('/citas')
        .send(
          cuerpoCita(
            h('18:00'),
            h('19:00'),
            '11111111-1111-4111-8111-111111111111',
          ),
        )
        .expect(404);
    });

    it('rechaza con 400 intentar fijar el estado desde el cuerpo', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // forbidNonWhitelisted: sin esto se podria crear una cita ya COMPLETADA,
      // saltandose entera la maquina de estados.
      await como(recepcion)
        .post('/citas')
        .send({ ...cuerpoCita(h('19:00'), h('20:00')), estado: 'COMPLETADA' })
        .expect(400);
    });

    it('rechaza con 400 intentar suplantar creadoPor', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await como(recepcion)
        .post('/citas')
        .send({
          ...cuerpoCita(h('19:00'), h('20:00')),
          creadoPor: ids[EMAIL_ADMIN],
        })
        .expect(400);
    });

    it('exige CSRF: sin cabecera, 403', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await request(app.getHttpServer())
        .post('/citas')
        .set('Cookie', [
          `${COOKIE_SESION}=${recepcion.cookieSesion}`,
          `${COOKIE_CSRF}=${recepcion.csrf}`,
        ])
        .send(cuerpoCita(h('19:00'), h('20:00')))
        .expect(403);
    });
  });

  // ==================================================================
  // 2. LA PRUEBA DE FUEGO: el EXCLUDE GIST por la via de la API
  // ==================================================================
  describe('2. EXCLUDE GIST: solapamiento por doctor', () => {
    it('RECHAZA con 409 una cita cruzada para el MISMO doctor', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // Ya existe 09:00-10:00 para doctorA, agendada en el bloque anterior.
      // 09:30-10:30 se cruza con ella.
      const respuesta = await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(h('09:30'), h('10:30')))
        .expect(409);

      // Llega como conflicto de negocio, NO como 500: es la prueba de que el
      // adaptador reconoce el SQLSTATE 23P01 y lo traduce. Sin esa traduccion,
      // recepcion veria "Error interno del servidor" cada vez que intentara
      // agendar sobre una franja ocupada.
      expect(respuesta.body.statusCode).toBe(409);
      expect(respuesta.body).toHaveProperty('traceId');
      // Y el mensaje no filtra el nombre del constraint ni SQL.
      expect(JSON.stringify(respuesta.body)).not.toMatch(/excl_|gist|tstzrange/i);

      // La cita cruzada NO se escribio.
      const cruzadas = await prisma.cita.count({
        where: {
          doctorId: doctorA,
          fechaHoraInicio: new Date(h('09:30')),
        },
      });
      expect(cruzadas).toBe(0);
    });

    it('RECHAZA una cita contenida dentro de otra', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // 09:15-09:45 cae entera dentro de 09:00-10:00.
      await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(h('09:15'), h('09:45')))
        .expect(409);
    });

    it('RECHAZA una cita que envuelve a otra', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // 08:00-11:00 contiene a 09:00-10:00.
      await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(h('08:00'), h('11:00')))
        .expect(409);
    });

    it('ACEPTA una franja que empieza justo cuando la otra acaba (limites "[)")', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // 10:00-11:00 tras 09:00-10:00. El instante final NO pertenece al
      // intervalo, asi que no hay cruce. Si el constraint usara limites
      // cerrados, esto se rechazaria y la clinica perderia el hueco entre
      // pacientes.
      await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(h('10:00'), h('11:00')))
        .expect(201);
    });

    it('ACEPTA la MISMA franja para un doctor DISTINTO', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // El EXCLUDE agrupa por doctor_id: dos doctores atienden en paralelo.
      await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(h('09:00'), h('10:00'), doctorB))
        .expect(201);
    });

    it('CANCELAR libera la franja: el WHERE parcial del EXCLUDE en accion', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // Se agenda en una franja limpia y se confirma que la ocupa.
      const primera = await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(h('16:00'), h('17:00')))
        .expect(201);
      const idPrimera = primera.body.id as string;

      await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(h('16:30'), h('17:30')))
        .expect(409);

      // Se cancela. El constraint lleva WHERE (estado <> 'CANCELADA'), asi que
      // la fila deja de participar en la comprobacion.
      const cancelada = await como(recepcion)
        .patch(`/citas/${idPrimera}/estado`)
        .send({ estado: 'CANCELADA' })
        .expect(200);
      expect(cancelada.body.ocupaAgenda).toBe(false);

      // Y ahora la misma cita cruzada SI entra.
      await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(h('16:30'), h('17:30')))
        .expect(201);

      // La cancelada sigue en la tabla: cancelar no es borrar.
      const enBase = await prisma.cita.findUnique({ where: { id: idPrimera } });
      expect(enBase).not.toBeNull();
      expect(enBase?.estado).toBe('CANCELADA');
    });

    it('una cita COMPLETADA NO libera la franja', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const cita = await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(h('20:00'), h('21:00')))
        .expect(201);
      const id = cita.body.id as string;

      // Recorrido completo hasta COMPLETADA.
      for (const estado of ['CHECKIN', 'EN_ATENCION', 'COMPLETADA']) {
        await como(recepcion)
          .patch(`/citas/${id}/estado`)
          .send({ estado })
          .expect(200);
      }

      // Solo CANCELADA esta en el WHERE del EXCLUDE: una cita atendida consumio
      // igualmente la agenda del doctor.
      await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(h('20:30'), h('21:30')))
        .expect(409);
    });

    /*
      LAS PRUEBAS DE ARRIBA COMPRUEBAN EL SOLAPAMIENTO EN SECUENCIA, y asi nunca
      habrian visto este defecto: con peticiones realmente simultaneas a la misma
      franja, el indice GiST del EXCLUDE inserta la entrada ANTES de buscar
      conflictos, las transacciones se esperan mutuamente y el motor mata a una con
      un deadlock (40P01). Sin el bloqueo por odontologo, el perdedor recibia un
      500. Ver `agenda-concurrente.ts`.

      ES UNA CARRERA, Y POR ESO VEINTE RONDAS. Antes de la correccion se midio el
      defecto en 1 ronda de cada 30 (y en esa ronda, siete de ocho peticiones con
      500), asi que una sola ronda casi siempre pasaria con el defecto dentro.
      Veinte la detectan aproximadamente la mitad de las veces: no es una
      garantia, es una alarma razonable por un coste de un par de segundos. Lo
      deterministico es la prueba unitaria de `esAbortoPorConcurrencia`.

      Se usa un dia propio para no tocar las franjas del resto del bloque.
    */
    it('ocho recepcionistas a la vez en la misma franja: una cita y siete 409, veinte veces', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      const enHora = (hora: number): string =>
        new Date(Date.UTC(2026, 10, 16, hora)).toISOString();

      for (let hora = 0; hora < 20; hora++) {
        const respuestas = await Promise.all(
          Array.from({ length: 8 }, () =>
            como(recepcion)
              .post('/citas')
              .send(cuerpoCita(enHora(hora), enHora(hora + 1))),
          ),
        );

        // Un 409 EXACTO para las perdedoras, no «cualquier cosa que no sea
        // 201»: la asercion laxa pasaria con el 500 dentro.
        const estados = respuestas.map((r) => r.status).sort();
        expect(estados).toEqual([201, 409, 409, 409, 409, 409, 409, 409]);
      }

      const creadas = await prisma.cita.count({
        where: {
          doctorId: doctorA,
          fechaHoraInicio: { gte: new Date(enHora(0)), lt: new Date(enHora(20)) },
        },
      });
      expect(creadas).toBe(20);
    });
  });

  // ------------------------------------------------------------------
  describe('3. Maquina de estados (PATCH /citas/:id/estado)', () => {
    let citaId: string;

    beforeAll(async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      const creada = await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(h('22:00'), h('23:00')))
        .expect(201);
      citaId = creada.body.id as string;
    });

    it('rechaza con 409 el salto de AGENDADA a COMPLETADA', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .patch(`/citas/${citaId}/estado`)
        .send({ estado: 'COMPLETADA' })
        .expect(409);

      // No es un descuido de interfaz: registraria como atendido a un paciente
      // que nunca llego, y de esa fila cuelgan la ficha clinica y el cobro.
      expect(respuesta.body.statusCode).toBe(409);
    });

    it('rechaza con 400 un estado que no existe en el enum', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // Si se pasara sin validar, el motor fallaria al castear a estado_cita y
      // eso saldria como 500 cuando en realidad es culpa del cliente.
      await como(recepcion)
        .patch(`/citas/${citaId}/estado`)
        .send({ estado: 'INVENTADO' })
        .expect(400);
    });

    it('permite el recorrido legal y expone las transiciones alcanzables', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const confirmada = await como(recepcion)
        .patch(`/citas/${citaId}/estado`)
        .send({ estado: 'CONFIRMADA' })
        .expect(200);

      expect(confirmada.body.estado).toBe('CONFIRMADA');
      expect(confirmada.body.transicionesPermitidas).toEqual([
        'CHECKIN',
        'CANCELADA',
        'NO_ASISTIO',
      ]);
    });

    it('reenviar el estado actual es idempotente, no un error', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await como(recepcion)
        .patch(`/citas/${citaId}/estado`)
        .send({ estado: 'CONFIRMADA' })
        .expect(200);
    });

    it('un estado final no admite ninguna salida', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await como(recepcion)
        .patch(`/citas/${citaId}/estado`)
        .send({ estado: 'CANCELADA' })
        .expect(200);

      await como(recepcion)
        .patch(`/citas/${citaId}/estado`)
        .send({ estado: 'AGENDADA' })
        .expect(409);
    });

    it('el odontologo SI puede avanzar estados: atiende la consulta', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      const odontologo = await sesionDe(EMAIL_ODONTOLOGO);

      const creada = await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(h('06:00'), h('07:00')))
        .expect(201);

      await como(odontologo)
        .patch(`/citas/${creada.body.id}/estado`)
        .send({ estado: 'CHECKIN' })
        .expect(200);
    });

    it('exige CSRF tambien en el cambio de estado', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await request(app.getHttpServer())
        .patch(`/citas/${citaId}/estado`)
        .set('Cookie', [
          `${COOKIE_SESION}=${recepcion.cookieSesion}`,
          `${COOKIE_CSRF}=${recepcion.csrf}`,
        ])
        .send({ estado: 'CANCELADA' })
        .expect(403);
    });

    it('devuelve 404 sobre una cita inexistente', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await como(recepcion)
        .patch('/citas/11111111-1111-4111-8111-111111111111/estado')
        .send({ estado: 'CANCELADA' })
        .expect(404);
    });
  });

  // ------------------------------------------------------------------
  describe('4. Consulta de la agenda (GET /citas)', () => {
    it('el personal ve la agenda con metadatos de paginacion', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .get('/citas?pagina=1&tamanoPagina=50')
        .expect(200);

      expect(respuesta.body.pagina).toBe(1);
      expect(respuesta.body.total).toBeGreaterThanOrEqual(2);
    });

    it('filtra por doctor', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .get(`/citas?doctorId=${doctorB}&tamanoPagina=50`)
        .expect(200);

      const items = respuesta.body.items as Array<{ doctorId: string }>;
      expect(items.length).toBeGreaterThanOrEqual(1);
      expect(items.every((c) => c.doctorId === doctorB)).toBe(true);
    });

    it('filtra por estado', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .get('/citas?estado=CANCELADA&tamanoPagina=50')
        .expect(200);

      const items = respuesta.body.items as Array<{ estado: string }>;
      expect(items.every((c) => c.estado === 'CANCELADA')).toBe(true);
    });

    it('la ventana temporal filtra por SOLAPAMIENTO, no por igualdad de inicio', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // Ventana 09:30-09:45: dentro de la cita 09:00-10:00, que empieza ANTES
      // de la ventana. Debe aparecer igualmente, porque ocupa parte de ella.
      const respuesta = await como(recepcion)
        .get(`/citas?desde=${h('09:30')}&hasta=${h('09:45')}&tamanoPagina=50`)
        .expect(200);

      const items = respuesta.body.items as Array<{
        fechaHoraInicio: string;
        doctorId: string;
      }>;
      expect(
        items.some(
          (c) => c.fechaHoraInicio === h('09:00') && c.doctorId === doctorA,
        ),
      ).toBe(true);
    });

    it('rechaza con 400 una ventana invertida', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      // Devolver una pagina vacia haria creer que es un dia sin citas.
      await como(recepcion)
        .get(`/citas?desde=${h('12:00')}&hasta=${h('10:00')}`)
        .expect(400);
    });

    it('rechaza con 400 un estado desconocido en el filtro', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      await como(recepcion).get('/citas?estado=INVENTADO').expect(400);
    });

    it('un tamanoPagina desmedido se acota', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .get('/citas?tamanoPagina=1000000')
        .expect(200);

      expect(respuesta.body.tamanoPagina).toBe(100);
    });

    it('el odontologo consulta la agenda (la suya: ver el bloque 7)', async () => {
      const odontologo = await sesionDe(EMAIL_ODONTOLOGO);
      await como(odontologo).get('/citas').expect(200);
    });

    it('no filtra datos de mas: solo la superficie declarada', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion).get('/citas').expect(200);
      const primera = (
        respuesta.body.items as Array<Record<string, unknown>>
      )[0];

      expect(Object.keys(primera).sort()).toEqual([
        'creadoEn',
        'creadoPor',
        'doctorId',
        'duracionMinutos',
        'estado',
        'fechaHoraFin',
        'fechaHoraInicio',
        'id',
        'ocupaAgenda',
        'pacienteId',
        // Añadido en la fase 4: es lo unico accionable que el paciente recibe al
        // reservar — sin el no sabria cuanto tiempo tiene para pagar (RN-05).
        'reservaExpiraEn',
        'tipoTratamientoId',
        'transicionesPermitidas',
      ]);
    });
  });

  // ------------------------------------------------------------------
  describe('5. Cita individual (GET /citas/:id)', () => {
    it('el personal accede a una cita concreta', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const lista = await como(recepcion).get('/citas').expect(200);
      const id = (lista.body.items as Array<{ id: string }>)[0].id;

      await como(recepcion).get(`/citas/${id}`).expect(200);
    });

    it('un paciente recibe 404, indistinguible de una cita inexistente', async () => {
      const paciente = await sesionDe(EMAIL_PACIENTE);
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const lista = await como(recepcion).get('/citas').expect(200);
      const idReal = (lista.body.items as Array<{ id: string }>)[0].id;
      const inexistente = '11111111-1111-4111-8111-111111111111';

      const real = await como(paciente).get(`/citas/${idReal}`);
      const nula = await como(paciente).get(`/citas/${inexistente}`);

      // Si los cuerpos difirieran, la diferencia misma seria el oraculo.
      expect(real.status).toBe(404);
      expect(real.status).toBe(nula.status);
      expect(real.body.message).toBe(nula.body.message);
    });

    it('rechaza con 400 un id que no es UUID', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);
      await como(recepcion).get('/citas/no-es-un-uuid').expect(400);
    });

    it('sin token, 401', async () => {
      await request(app.getHttpServer()).get('/citas').expect(401);
    });
  });

  // ------------------------------------------------------------------
  /*
    EL TRIAJE VINCULADO A LA CITA, Y QUIEN LO VE.

    Antes del 2026-10-08 ninguna respuesta de citas mostraba el triaje, asi que
    no habia nada que aislar. Desde que el odontologo lo ve en su agenda, hacen
    falta dos garantias que solo una prueba contra la API real puede dar:

      - que recepcion NO lo recibe —ni la clave en el JSON—;
      - que una cita no puede vincular el triaje de otra persona.

    Las sesiones se insertan directamente: la clasificacion llama al modelo, y lo
    que aqui se prueba no es el modelo sino quien ve su salida. Se usa un dia
    propio para no tocar las franjas del resto de la suite.
  */
  describe('6. Triaje vinculado: aislamiento clinico', () => {
    const DIA_TRIAJE = '2026-11-23';
    const enDiaTriaje = (hora: string): string =>
      `${DIA_TRIAJE}T${hora}:00.000Z`;
    const RAZONAMIENTO =
      'Dolor agudo tras un golpe hace dos dias: conviene valorarlo pronto.';

    let triajePropio: string;
    let triajeAjeno: string;
    let citaConTriaje: string;

    const crearTriaje = async (paciente: string | null): Promise<string> => {
      const fila = await prisma.triajeSesion.create({
        data: {
          pacienteId: paciente,
          urgencia: 'ALTA',
          especialidadSugerida: 'ENDODONCIA',
          modelo: MODELO_TRIAJE_DE_ESTA_SUITE,
          versionPrompt: 'triaje-v1',
          resumenClasificacion: {
            razonamientoOrientativo: RAZONAMIENTO,
            redacciones: {},
          },
        },
      });
      return fila.id;
    };

    beforeAll(async () => {
      triajePropio = await crearTriaje(pacienteId);
      // `paciente_id` no tiene FK: basta un UUID que no es este expediente.
      triajeAjeno = await crearTriaje('99999999-9999-4999-8999-999999999999');
    });

    it('el paciente reserva vinculando SU triaje: 201 RESERVADA', async () => {
      const paciente = await sesionDe(EMAIL_PACIENTE);

      const respuesta = await como(paciente)
        .post('/citas')
        .send({
          doctorId: doctorA,
          tipoTratamientoId,
          triajeSesionId: triajePropio,
          fechaHoraInicio: enDiaTriaje('10:00'),
          fechaHoraFin: enDiaTriaje('11:00'),
        })
        .expect(201);

      expect(respuesta.body.estado).toBe('RESERVADA');
      citaConTriaje = respuesta.body.id as string;

      const enBase = await prisma.cita.findUnique({
        where: { id: citaConTriaje },
      });
      expect(enBase?.triajeSesionId).toBe(triajePropio);
    });

    it('el triaje de OTRO paciente se rechaza con 404 y no se escribe nada', async () => {
      const paciente = await sesionDe(EMAIL_PACIENTE);
      const antes = await prisma.cita.count({
        where: { triajeSesionId: triajeAjeno },
      });

      await como(paciente)
        .post('/citas')
        .send({
          doctorId: doctorA,
          tipoTratamientoId,
          triajeSesionId: triajeAjeno,
          fechaHoraInicio: enDiaTriaje('12:00'),
          fechaHoraFin: enDiaTriaje('13:00'),
        })
        .expect(404);

      expect(
        await prisma.cita.count({ where: { triajeSesionId: triajeAjeno } }),
      ).toBe(antes);
    });

    /*
      LA PRUEBA QUE PIDIO EL CLIENTE: recepcion pide una cita que tiene triaje y
      la respuesta no lleva NADA de el. Se comprueba sobre el texto crudo de la
      respuesta, no solo sobre `body.triaje`: un campo con otro nombre —o el
      razonamiento colado en otro sitio— tambien seria una fuga.
    */
    it('RECEPCIONISTA: ni GET /citas/:id ni GET /citas llevan el triaje', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const una = await como(recepcion)
        .get(`/citas/${citaConTriaje}`)
        .expect(200);
      expect(una.body).not.toHaveProperty('triaje');
      expect(una.text).not.toContain(RAZONAMIENTO);
      expect(una.text).not.toMatch(/urgencia|razonamiento|especialidadSugerida/i);

      const lista = await como(recepcion)
        .get(`/citas?doctorId=${doctorA}&desde=${enDiaTriaje('00:00')}&hasta=${enDiaTriaje('23:59')}`)
        .expect(200);
      const enLista = (lista.body.items as Array<{ id: string }>).find(
        (c) => c.id === citaConTriaje,
      );
      expect(enLista).toBeDefined();
      expect(enLista).not.toHaveProperty('triaje');
      expect(lista.text).not.toContain(RAZONAMIENTO);
    });

    it('RECEPCIONISTA tampoco lo relee por GET /triaje/:id: 403', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await como(recepcion).get(`/triaje/${triajePropio}`).expect(403);
    });

    it('el ODONTOLOGO titular SI ve urgencia, especialidad y razonamiento', async () => {
      const doctor = await sesionDe(EMAIL_ODONTOLOGO);

      const respuesta = await como(doctor)
        .get(`/citas/${citaConTriaje}`)
        .expect(200);

      expect(respuesta.body.triaje).toEqual({
        urgencia: 'ALTA',
        especialidadSugerida: 'ENDODONCIA',
        razonamientoOrientativo: RAZONAMIENTO,
        clasificadoEn: expect.any(String),
      });
    });

    /*
      Antes del 2026-10-09 el otro odontologo VEIA la cita, sin el triaje. Desde
      la agenda propia no ve ni la cita: 404, como si no existiera.
    */
    it('otro ODONTOLOGO no alcanza la cita, y menos su triaje: 404', async () => {
      const otro = await sesionDe(EMAIL_ODONTOLOGO_B);

      const respuesta = await como(otro)
        .get(`/citas/${citaConTriaje}`)
        .expect(404);

      expect(respuesta.body).not.toHaveProperty('triaje');
      expect(respuesta.text).not.toContain(RAZONAMIENTO);
    });

    /*
      LA PUERTA LATERAL DEL LEDGER, CERRADA. Antes, este PATCH agendaba la reserva
      sin asiento del adelanto. El unico camino es la confirmacion de pago.
    */
    it('RESERVADA -> AGENDADA por PATCH /estado: 409 y la cita sigue RESERVADA', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      await como(recepcion)
        .patch(`/citas/${citaConTriaje}/estado`)
        .send({ estado: 'AGENDADA' })
        .expect(409);

      const enBase = await prisma.cita.findUnique({
        where: { id: citaConTriaje },
      });
      expect(enBase?.estado).toBe('RESERVADA');
    });
  });

  // ------------------------------------------------------------------
  /*
    AGENDA PROPIA DEL ODONTOLOGO (2026-10-09).

    La agenda deja de ser compartida entre odontologos: cada uno ve SOLO sus
    citas. La restriccion vive en el WHERE de la consulta —el `doctorId` del
    token se impone y el del query string se descarta—, asi que lo que hay que
    certificar es la respuesta de red, no una pantalla: que el JSON del
    odontologo A no contiene NINGUNA cita del B, ni pidiendolas por nombre.
  */
  describe('7. Agenda propia: el odontologo A no ve las citas del B', () => {
    const DIA_PROPIO = '2026-11-04';
    const en = (hora: string): string => `${DIA_PROPIO}T${hora}:00.000Z`;
    let citaDeA: string;
    let citaDeB: string;

    beforeAll(async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const a = await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(en('14:00'), en('15:00'), doctorA))
        .expect(201);
      const b = await como(recepcion)
        .post('/citas')
        .send(cuerpoCita(en('14:00'), en('15:00'), doctorB))
        .expect(201);

      citaDeA = a.body.id as string;
      citaDeB = b.body.id as string;
    });

    const ventana = `desde=${en('00:00')}&hasta=${en('23:59')}&tamanoPagina=100`;

    it('GET /citas del odontologo A: ninguna cita del B, y si la suya', async () => {
      const odontologoA = await sesionDe(EMAIL_ODONTOLOGO);

      const respuesta = await como(odontologoA)
        .get(`/citas?${ventana}`)
        .expect(200);

      const items = respuesta.body.items as Array<{
        id: string;
        doctorId: string;
      }>;
      expect(items.map((c) => c.id)).toContain(citaDeA);
      expect(items.some((c) => c.doctorId === doctorB)).toBe(false);
      expect(respuesta.text).not.toContain(citaDeB);
      expect(respuesta.text).not.toContain(doctorB);
      // El total sale del mismo WHERE: tampoco cuenta las ajenas.
      expect(respuesta.body.total).toBe(items.length);
    });

    it('pedir ?doctorId=<B> no amplia nada: el filtro del token manda', async () => {
      const odontologoA = await sesionDe(EMAIL_ODONTOLOGO);

      const respuesta = await como(odontologoA)
        .get(`/citas?${ventana}&doctorId=${doctorB}`)
        .expect(200);

      const items = respuesta.body.items as Array<{ doctorId: string }>;
      expect(items.every((c) => c.doctorId === doctorA)).toBe(true);
      expect(respuesta.text).not.toContain(citaDeB);
    });

    it('y en sentido inverso: el B no ve la del A', async () => {
      const odontologoB = await sesionDe(EMAIL_ODONTOLOGO_B);

      const respuesta = await como(odontologoB)
        .get(`/citas?${ventana}`)
        .expect(200);

      const items = respuesta.body.items as Array<{ id: string }>;
      expect(items.map((c) => c.id)).toContain(citaDeB);
      expect(respuesta.text).not.toContain(citaDeA);
    });

    it('GET /citas/:id de una cita del B: 404 indistinguible de una inexistente', async () => {
      const odontologoA = await sesionDe(EMAIL_ODONTOLOGO);

      const ajena = await como(odontologoA).get(`/citas/${citaDeB}`);
      const nula = await como(odontologoA).get(
        '/citas/11111111-1111-4111-8111-111111111111',
      );

      expect(ajena.status).toBe(404);
      expect(ajena.body.message).toBe(nula.body.message);
    });

    it('tampoco puede cambiarle el estado: 404 y la cita sigue igual', async () => {
      const odontologoA = await sesionDe(EMAIL_ODONTOLOGO);

      await como(odontologoA)
        .patch(`/citas/${citaDeB}/estado`)
        .send({ estado: 'CANCELADA' })
        .expect(404);

      const enBase = await prisma.cita.findUnique({ where: { id: citaDeB } });
      expect(enBase?.estado).toBe('AGENDADA');
    });

    it('RECEPCION conserva la vista consolidada: ve las dos', async () => {
      const recepcion = await sesionDe(EMAIL_RECEPCION);

      const respuesta = await como(recepcion)
        .get(`/citas?${ventana}`)
        .expect(200);

      const ids = (respuesta.body.items as Array<{ id: string }>).map(
        (c) => c.id,
      );
      expect(ids).toEqual(expect.arrayContaining([citaDeA, citaDeB]));
    });
  });
});
