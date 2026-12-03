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

import { existsSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { AppModule } from '../src/app.module';
import {
  CARPETA_DE_TRATAMIENTOS,
  PREFIJO_PUBLICO_DE_TRATAMIENTOS,
} from '../src/modules/servicios-portal/infrastructure/almacenamiento/almacen-en-disco';
import { PARAMETROS_ARGON2ID } from '../src/modules/auth/infrastructure/services/argon2-password-hasher.adapter';

/**
 * Pruebas E2E del catalogo de Tipos de Tratamiento.
 *
 * Tres bloques son los que justifican la suite, porque comprueban cosas que no
 * se ven leyendo un 201:
 *
 *   BLOQUE 4 — el AISLAMIENTO ENTRE CATALOGOS es real. Es la regla de negocio
 *   central del modulo: tres odontologos independientes comparten consultorio
 *   pero no tarifas. Se verifica que dos doctores pueden tener el MISMO nombre
 *   —la clave unica es por doctor, no global—, que ninguno puede modificar ni
 *   retirar lo del otro, y que el dueño se resuelve desde el token y no desde el
 *   cuerpo de la peticion.
 *
 *   BLOQUE 6 — la BAJA ES LOGICA Y NO EXISTE EL BORRADO. Se comprueba que el
 *   verbo DELETE no esta expuesto, que desactivar conserva la fila intacta y que
 *   el tratamiento retirado sigue siendo consultable — porque las citas y los
 *   presupuestos historicos que lo referencian tienen que poder explicarse.
 *
 *   BLOQUE 8 — la NORMALIZACION del nombre hace que la clave unica signifique
 *   algo. Se da de alta el mismo nombre con distinto espaciado y se verifica que
 *   el segundo intento choca con un 409 en vez de crear una entrada gemela
 *   indistinguible a simple vista.
 *
 * Igual que las otras suites, se neutraliza el almacen del throttler; el rate
 * limiting queda fuera de cobertura como hueco conocido.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.tt.admin@duodent.test';
const EMAIL_RECEPCION = 'e2e.tt.recepcion@duodent.test';
const EMAIL_ODONTOLOGO_A = 'e2e.tt.odontologo.a@duodent.test';
const EMAIL_ODONTOLOGO_B = 'e2e.tt.odontologo.b@duodent.test';
/** Rol ODONTOLOGO pero SIN fila en `doctores`: la distincion ROL / PERFIL. */
const EMAIL_SIN_PERFIL = 'e2e.tt.odontologo.sinperfil@duodent.test';
const EMAIL_PACIENTE = 'e2e.tt.paciente@duodent.test';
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

describe('Tipos de Tratamiento (E2E)', () => {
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

    await verificarEsquemaDelCatalogo();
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
        numeroColegiatura: 'TT-1111',
      },
    });
    doctorA = dA.id;

    const dB = await prisma.doctor.create({
      data: {
        usuarioId: ids[EMAIL_ODONTOLOGO_B],
        especialidad: 'CIRUGIA_ORAL',
        numeroColegiatura: 'TT-2222',
      },
    });
    doctorB = dB.id;

    await prisma.paciente.create({
      data: {
        usuarioId: ids[EMAIL_PACIENTE],
        responsableUsuarioId: ids[EMAIL_PACIENTE],
        nombreCompleto: 'Paciente Del Catalogo',
        fechaNacimiento: new Date('1993-07-19T00:00:00.000Z'),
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
   * Precondicion explicita: sin la clave unica compuesta, el bloque 4 pasaria a
   * verde reportando que los catalogos estan aislados cuando en realidad nada lo
   * impondria. Es el peor fallo posible de esta suite —un falso verde sobre su
   * afirmacion central—, asi que se comprueba antes de ejecutar nada.
   *
   * Se verifica la garantia REAL del motor, no la declaracion de Prisma: son
   * cosas distintas y solo la primera protege los datos.
   *
   * SE CONSULTA `pg_indexes` Y NO `pg_constraint`, y el detalle costo un falso
   * rojo: el `@@unique([doctorId, nombre])` del esquema NO se compila a una
   * table constraint, sino a un `CREATE UNIQUE INDEX
   * tipos_tratamiento_doctor_id_nombre_key`. Un indice unico impone la misma
   * garantia y produce el mismo SQLSTATE 23505, pero no aparece en
   * `pg_constraint` con `contype = 'u'`. Buscarlo alli da "no existe" sobre algo
   * que si esta — justo el falso negativo que esta funcion existe para evitar.
   */
  async function verificarEsquemaDelCatalogo(): Promise<void> {
    const indices = await prisma.$queryRaw<Array<{ indexdef: string }>>`
      SELECT indexdef
        FROM pg_indexes
       WHERE tablename = 'tipos_tratamiento'
    `;

    const tieneUnicaCompuesta = indices.some(
      (i) =>
        i.indexdef.includes('UNIQUE INDEX') &&
        i.indexdef.includes('doctor_id') &&
        i.indexdef.includes('nombre'),
    );

    if (!tieneUnicaCompuesta) {
      throw new Error(
        'ABORTADO: falta el indice UNIQUE (doctor_id, nombre) en ' +
          'tipos_tratamiento. Sin el, el aislamiento entre catalogos no esta ' +
          'impuesto y esta suite no puede verificarlo.',
      );
    }

    const columnas = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
        FROM information_schema.columns
       WHERE table_name = 'tipos_tratamiento'
         AND column_name = 'activo'
    `;

    if (columnas.length === 0) {
      throw new Error(
        'ABORTADO: falta la columna tipos_tratamiento.activo en duodent_test. ' +
          'La baja logica no se puede verificar sin ella.',
      );
    }
  }

  /**
   * Orden obligatorio por las FK, todas ON DELETE RESTRICT:
   * tipos_tratamiento -> doctores/pacientes -> refresh_tokens -> usuarios.
   *
   * Esta suite NO crea citas ni presupuestos, asi que nada referencia a los
   * tratamientos y se pueden retirar directamente. Es justo la situacion en la
   * que un DELETE por la API habria funcionado —y por la que no existe: habria
   * funcionado AQUI y fallado en cuanto el tratamiento tuviera una cita.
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
      .send({ email, password: PASSWORD });

    const cookieSesion = leerCookie(
      cabecerasDe(login),
      COOKIE_SESION,
    ) as string;

    return { cookieSesion, csrf };
  }

  const conSesion = (sesion: Sesion): string =>
    `${COOKIE_SESION}=${sesion.cookieSesion}; ${COOKIE_CSRF}=${sesion.csrf}`;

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

  const patchCon = (
    sesion: Sesion,
    ruta: string,
    cuerpo: Record<string, unknown>,
  ): request.Test =>
    request(app.getHttpServer())
      .patch(ruta)
      .set('Cookie', conSesion(sesion))
      .set('x-csrf-token', sesion.csrf)
      .send(cuerpo);

  const getCon = (sesion: Sesion, ruta: string): request.Test =>
    request(app.getHttpServer())
      .get(ruta)
      .set('Cookie', `${COOKIE_SESION}=${sesion.cookieSesion}`);

  /** Cuerpo de alta valido, con lo que se quiera sobrescrito. */
  const cuerpoAlta = (
    sobrescribir: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    nombre: 'Tratamiento De Prueba',
    precioBase: '150.00',
    duracionMinutos: 45,
    ...sobrescribir,
  });

  /**
   * Da de alta un tratamiento y devuelve su id, fallando ruidosamente si no.
   *
   * Cada llamada usa un nombre distinto: la clave unica es por doctor, asi que
   * reutilizar el nombre dentro del mismo catalogo produciria un 409 y un fallo
   * desconcertante en un test que no iba de eso.
   */
  async function alta(
    sesion: Sesion,
    sobrescribir: Record<string, unknown> = {},
  ): Promise<string> {
    const respuesta = await postCon(
      sesion,
      '/tipos-tratamiento',
      cuerpoAlta(sobrescribir),
    ).expect(201);

    return respuesta.body.id as string;
  }

  let contador = 0;
  /** Nombre unico por test, para no chocar con la clave unica sin querer. */
  const nombreUnico = (prefijo: string): string => {
    contador += 1;
    return `${prefijo} ${contador}`;
  };

  // -------------------------------------------------------------------------
  // BLOQUE 1 — Autenticacion
  // -------------------------------------------------------------------------
  describe('1. Autenticacion', () => {
    it('sin token, el listado responde 401', async () => {
      await request(app.getHttpServer()).get('/tipos-tratamiento').expect(401);
    });

    it('sin token, el alta responde 401', async () => {
      await request(app.getHttpServer())
        .post('/tipos-tratamiento')
        .send(cuerpoAlta())
        .expect(401);
    });

    it('sin token, la consulta por id responde 401', async () => {
      await request(app.getHttpServer())
        .get(`/tipos-tratamiento/${UUID_INEXISTENTE}`)
        .expect(401);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 2 — Restricciones de rol
  // -------------------------------------------------------------------------
  describe('2. Restricciones de rol', () => {
    it('un ODONTOLOGO con perfil da de alta y recibe 201', async () => {
      const respuesta = await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('Alta valida') }),
      ).expect(201);

      expect(respuesta.body.activo).toBe(true);
      // El dueño sale del TOKEN, nunca del cuerpo.
      expect(respuesta.body.doctorId).toBe(doctorA);
    });

    it('un RECEPCIONISTA NO da de alta: 403', async () => {
      // Fijar que se ofrece, cuanto dura y cuanto cuesta es un juicio
      // profesional; recepcion agenda y cobra, no define la oferta.
      await postCon(
        sesionRecepcion,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('De recepcion') }),
      ).expect(403);
    });

    it('un SUPERADMIN NO da de alta: 403', async () => {
      // Queda fuera a proposito, igual que en la emision de presupuestos y en la
      // firma de fichas: seria oferta sin responsable profesional detras.
      await postCon(
        sesionAdmin,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('De admin') }),
      ).expect(403);
    });

    /*
      EL PACIENTE SI VE EL CATALOGO DESDE EL CIERRE DE LA FASE 4. Antes esta
      prueba afirmaba 403, y el cambio es de contrato: sin catalogo no hay nada
      que reservar.

      EL PRECIO ES EL ARGUMENTO, no el riesgo: es lo que le permite saber cuanto
      sera el adelanto del 30% ANTES de comprometer una franja. Ocultarselo le
      pediria reservar a ciegas, lo contrario de lo que RN-06 pretende.
    */
    it('un paciente ve el catalogo con precio y duracion', async () => {
      const respuesta = await getCon(
        sesionPaciente,
        '/tipos-tratamiento',
      ).expect(200);

      expect(respuesta.body.items.length).toBeGreaterThan(0);
      expect(respuesta.body.items[0]).toEqual(
        expect.objectContaining({
          nombre: expect.any(String),
          precioBase: expect.any(String),
          duracionMinutos: expect.any(Number),
          activo: expect.any(Boolean),
        }),
      );
    });

    /*
      EL FILTRO `activo = true` SE LE IMPONE, y descarta lo que pida.

      Sin esto, el paciente podria pedir `?activo=false`, elegir un tratamiento
      retirado y producir una reserva que recepcion no podria cobrar porque ese
      tratamiento ya no se ofrece. Es la misma doctrina que impone el
      `pacienteId` del token en el listado de citas.
    */
    it('al paciente se le impone activo=true, aunque pida lo retirado', async () => {
      const conFalse = await getCon(
        sesionPaciente,
        '/tipos-tratamiento?activo=false',
      ).expect(200);

      // Pidio lo retirado y no recibe ninguno: todos vienen activos.
      expect(
        (conFalse.body.items as Array<{ activo: boolean }>).every(
          (t) => t.activo === true,
        ),
      ).toBe(true);

      const sinFiltro = await getCon(
        sesionPaciente,
        '/tipos-tratamiento',
      ).expect(200);

      expect(
        (sinFiltro.body.items as Array<{ activo: boolean }>).every(
          (t) => t.activo === true,
        ),
      ).toBe(true);
    });

    /*
      Y EL PERSONAL SIGUE VIENDO LO RETIRADO: la imposicion es solo para el
      paciente. Sin esta prueba, imponer el filtro a todos pasaria inadvertido y
      un odontologo perderia la via de reactivar lo que dio de baja.
    */
    it('el personal SI puede pedir lo retirado', async () => {
      const respuesta = await getCon(
        sesionRecepcion,
        '/tipos-tratamiento?activo=false',
      ).expect(200);

      expect(
        (respuesta.body.items as Array<{ activo: boolean }>).every(
          (t) => t.activo === false,
        ),
      ).toBe(true);
    });

    it('pero no puede crear un tratamiento', async () => {
      await postCon(
        sesionPaciente,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('Paciente') }),
      ).expect(403);
    });

    it('un ODONTOLOGO con rol pero SIN perfil de doctor: 403', async () => {
      // La distincion ROL / PERFIL. RolesGuard le deja pasar —su rol es
      // correcto— y es el caso de uso quien lo para al no encontrar su fila en
      // `doctores`.
      const respuesta = await postCon(
        sesionSinPerfil,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('Sin perfil') }),
      ).expect(403);

      // Es un OperacionNoPermitidaError, asi que el mensaje SI llega intacto al
      // cliente: sin el, el odontologo no sabria que le falta un alta
      // administrativa y no un permiso.
      expect(respuesta.body.mensaje ?? respuesta.body.message).toContain(
        'perfil de doctor',
      );
    });

    it('RECEPCIONISTA si puede LEER el catalogo: 200', async () => {
      // El aislamiento del modulo es de ESCRITURA. Recepcion agenda con los tres
      // odontologos y necesita ver que ofrece cada uno.
      await getCon(sesionRecepcion, '/tipos-tratamiento').expect(200);
    });

    it('SUPERADMIN si puede LEER el catalogo: 200', async () => {
      await getCon(sesionAdmin, '/tipos-tratamiento').expect(200);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 3 — CSRF en las mutaciones
  // -------------------------------------------------------------------------
  describe('3. CSRF', () => {
    it('el alta sin cabecera CSRF responde 403', async () => {
      await request(app.getHttpServer())
        .post('/tipos-tratamiento')
        .set('Cookie', conSesion(sesionDoctorA))
        .send(cuerpoAlta({ nombre: nombreUnico('Sin csrf') }))
        .expect(403);
    });

    it('la actualizacion sin cabecera CSRF responde 403', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Con csrf') });

      await request(app.getHttpServer())
        .patch(`/tipos-tratamiento/${id}`)
        .set('Cookie', conSesion(sesionDoctorA))
        .send({ activo: false })
        .expect(403);
    });

    it('el alta con una cabecera CSRF que no coincide responde 403', async () => {
      await request(app.getHttpServer())
        .post('/tipos-tratamiento')
        .set('Cookie', conSesion(sesionDoctorA))
        .set('x-csrf-token', 'token-que-no-es')
        .send(cuerpoAlta({ nombre: nombreUnico('Csrf falso') }))
        .expect(403);
    });

    it('la LECTURA no exige CSRF: el guard ignora los metodos seguros', async () => {
      await getCon(sesionDoctorA, '/tipos-tratamiento').expect(200);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 4 — Aislamiento de catalogos entre doctores  (el nucleo del modulo)
  // -------------------------------------------------------------------------
  describe('4. Aislamiento de catalogos entre doctores', () => {
    it('dos doctores pueden tener el MISMO nombre: la clave unica es por doctor', async () => {
      // Es la regla de negocio central. Tres odontologos independientes
      // comparten consultorio pero no tarifas: "Endodoncia" existe en el
      // catalogo de cada uno, con su precio y su duracion.
      const nombre = nombreUnico('Endodoncia compartida');

      const deA = await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre, precioBase: '750.00' }),
      ).expect(201);

      const deB = await postCon(
        sesionDoctorB,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre, precioBase: '900.00' }),
      ).expect(201);

      expect(deA.body.doctorId).toBe(doctorA);
      expect(deB.body.doctorId).toBe(doctorB);
      expect(deA.body.id).not.toBe(deB.body.id);
      // Mismo tratamiento, precio distinto: exactamente lo que el negocio pide.
      expect(deA.body.precioBase).toBe('750.00');
      expect(deB.body.precioBase).toBe('900.00');
    });

    it('el mismo nombre DOS VECES en el catalogo propio choca: 409', async () => {
      const nombre = nombreUnico('Duplicado propio');

      await postCon(sesionDoctorA, '/tipos-tratamiento', cuerpoAlta({ nombre }))
        .expect(201);

      await postCon(sesionDoctorA, '/tipos-tratamiento', cuerpoAlta({ nombre }))
        .expect(409);
    });

    it('el doctorId enviado en el cuerpo se RECHAZA: el dueño sale del token', async () => {
      // Es la salvaguarda que impide publicar tratamientos y precios en el
      // catalogo de un colega. `forbidNonWhitelisted` lo para con un 400
      // explicito en vez de ignorarlo en silencio.
      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('Con dueño'), doctorId: doctorB }),
      ).expect(400);
    });

    it('un doctor NO puede modificar el tratamiento de otro: 403', async () => {
      const deA = await alta(sesionDoctorA, {
        nombre: nombreUnico('Solo de A'),
      });

      // 403 y no 404 a proposito: el listado esta abierto a todo el personal, asi
      // que B YA PUEDE VER este tratamiento. Un 404 no ocultaria nada y le haria
      // creer que desaparecio.
      await patchCon(sesionDoctorB, `/tipos-tratamiento/${deA}`, {
        precioBase: '1.00',
      }).expect(403);
    });

    it('un doctor NO puede retirar el tratamiento de otro: 403', async () => {
      const deA = await alta(sesionDoctorA, {
        nombre: nombreUnico('Intocable de A'),
      });

      await patchCon(sesionDoctorB, `/tipos-tratamiento/${deA}`, {
        activo: false,
      }).expect(403);
    });

    it('el rechazo no deja rastro: el tratamiento ajeno queda intacto', async () => {
      const deA = await alta(sesionDoctorA, {
        nombre: nombreUnico('Verificado tras rechazo'),
        precioBase: '500.00',
      });

      await patchCon(sesionDoctorB, `/tipos-tratamiento/${deA}`, {
        precioBase: '1.00',
        activo: false,
      }).expect(403);

      const tras = await getCon(sesionDoctorA, `/tipos-tratamiento/${deA}`)
        .expect(200);

      expect(tras.body.precioBase).toBe('500.00');
      expect(tras.body.activo).toBe(true);
    });

    it('un doctor SI puede modificar lo suyo: 200', async () => {
      const deA = await alta(sesionDoctorA, { nombre: nombreUnico('Editable') });

      const respuesta = await patchCon(sesionDoctorA, `/tipos-tratamiento/${deA}`, {
        precioBase: '199.99',
      }).expect(200);

      expect(respuesta.body.precioBase).toBe('199.99');
    });

    it('?doctorId acota el listado al catalogo de ese doctor', async () => {
      await alta(sesionDoctorB, { nombre: nombreUnico('Filtrado de B') });

      const respuesta = await getCon(
        sesionRecepcion,
        `/tipos-tratamiento?doctorId=${doctorB}&tamanoPagina=100`,
      ).expect(200);

      expect(respuesta.body.items.length).toBeGreaterThan(0);
      // Todos los devueltos son de B y ninguno de A.
      for (const item of respuesta.body.items) {
        expect(item.doctorId).toBe(doctorB);
      }
    });

    it('sin ?doctorId, recepcion ve el catalogo de AMBOS doctores', async () => {
      // No es una fuga: el aislamiento es de escritura. Quien agenda necesita el
      // catalogo completo de la clinica.
      const respuesta = await getCon(
        sesionRecepcion,
        '/tipos-tratamiento?tamanoPagina=100',
      ).expect(200);

      const duenos = new Set(
        respuesta.body.items.map((i: { doctorId: string }) => i.doctorId),
      );

      expect(duenos.has(doctorA)).toBe(true);
      expect(duenos.has(doctorB)).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 5 — Validaciones de esquema
  // -------------------------------------------------------------------------
  describe('5. Validaciones de esquema', () => {
    it('rechaza un nombre mas corto que el minimo', async () => {
      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: 'ab' }),
      ).expect(400);
    });

    it('rechaza un nombre que solo son espacios', async () => {
      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: '     ' }),
      ).expect(400);
    });

    it('rechaza un nombre por encima de VARCHAR(150)', async () => {
      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: 'x'.repeat(151) }),
      ).expect(400);
    });

    it('rechaza un precio enviado como NUMERO JSON', async () => {
      // La decision mas importante del DTO: un numero JSON ya seria un flotante
      // IEEE 754 antes de que ninguna validacion pudiera opinar.
      const respuesta = await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('Precio numerico'), precioBase: 150 }),
      ).expect(400);

      expect(JSON.stringify(respuesta.body)).toContain('precioBase');
    });

    it('rechaza un precio con coma como separador', async () => {
      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('Coma'), precioBase: '150,00' }),
      ).expect(400);
    });

    it('rechaza un precio con tres decimales', async () => {
      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('Tres dec'), precioBase: '150.005' }),
      ).expect(400);
    });

    it('rechaza un precio negativo', async () => {
      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('Negativo'), precioBase: '-10.00' }),
      ).expect(400);
    });

    it('rechaza un precio por encima del techo de DECIMAL(10,2)', async () => {
      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({
          nombre: nombreUnico('Desbordado'),
          precioBase: '100000000.00',
        }),
      ).expect(400);
    });

    it('rechaza una duracion de cero minutos', async () => {
      // Un cero produciria un rango de agenda vacio, y un rango vacio NO SOLAPA
      // CON NADA: el EXCLUDE de Postgres dejaria pasar dos citas a la misma hora.
      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('Cero min'), duracionMinutos: 0 }),
      ).expect(400);
    });

    it('rechaza una duracion negativa', async () => {
      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('Neg min'), duracionMinutos: -30 }),
      ).expect(400);
    });

    it('rechaza una duracion no entera', async () => {
      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('Media hora'), duracionMinutos: 30.5 }),
      ).expect(400);
    });

    it('rechaza una duracion mayor que una jornada', async () => {
      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('Larga'), duracionMinutos: 481 }),
      ).expect(400);
    });

    it('rechaza el techo del SMALLINT, que la columna si admitiria', async () => {
      // 32767 minutos son 23 dias de agenda bloqueada. El limite es de negocio.
      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('Smallint'), duracionMinutos: 32_767 }),
      ).expect(400);
    });

    it('rechaza `activo` en el alta: todo tratamiento nace ofertable', async () => {
      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('Nace inactivo'), activo: false }),
      ).expect(400);
    });

    it('rechaza un campo desconocido (forbidNonWhitelisted)', async () => {
      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: nombreUnico('Extra'), colorFavorito: 'azul' }),
      ).expect(400);
    });

    it('rechaza un id de ruta que no es UUID', async () => {
      await patchCon(sesionDoctorA, '/tipos-tratamiento/no-es-uuid', {
        activo: false,
      }).expect(400);
    });

    it('rechaza `activo` como cadena en vez de booleano', async () => {
      // Sin esto, @Type(() => Boolean) convertiria "false" en `true` y una
      // peticion para RETIRAR acabaria activando el tratamiento.
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Booleano') });

      await patchCon(sesionDoctorA, `/tipos-tratamiento/${id}`, {
        activo: 'false',
      }).expect(400);
    });

    it('rechaza un PATCH sin ningun campo', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Patch vacio') });

      await patchCon(sesionDoctorA, `/tipos-tratamiento/${id}`, {}).expect(400);
    });

    it('rechaza un tamanoPagina por encima del techo', async () => {
      await getCon(sesionRecepcion, '/tipos-tratamiento?tamanoPagina=101')
        .expect(400);
    });

    it('rechaza un ?activo que no es true ni false', async () => {
      await getCon(sesionRecepcion, '/tipos-tratamiento?activo=quiza')
        .expect(400);
    });

    it('un tratamiento inexistente responde 404', async () => {
      await getCon(sesionDoctorA, `/tipos-tratamiento/${UUID_INEXISTENTE}`)
        .expect(404);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 6 — Baja logica: no existe el borrado
  // -------------------------------------------------------------------------
  describe('6. Baja logica (no existe el borrado)', () => {
    it('el verbo DELETE NO esta expuesto: 404', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Sin delete') });

      // No hay ruta que lo atienda, y es deliberado: un DELETE funcionaria para
      // un tratamiento recien creado y fallaria para uno ya usado por una cita
      // —ON DELETE RESTRICT—, es decir, funcionaria A VECES.
      await request(app.getHttpServer())
        .delete(`/tipos-tratamiento/${id}`)
        .set('Cookie', conSesion(sesionDoctorA))
        .set('x-csrf-token', sesionDoctorA.csrf)
        .expect(404);
    });

    it('desactivar devuelve 200 con activo en false', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Retirable') });

      const respuesta = await patchCon(sesionDoctorA, `/tipos-tratamiento/${id}`, {
        activo: false,
      }).expect(200);

      expect(respuesta.body.activo).toBe(false);
    });

    it('el tratamiento retirado SIGUE siendo consultable', async () => {
      // Tiene que serlo: las citas y presupuestos historicos que lo referencian
      // necesitan poder explicar que se ofrecio y a que precio.
      const id = await alta(sesionDoctorA, {
        nombre: nombreUnico('Retirado consultable'),
        precioBase: '321.00',
      });

      await patchCon(sesionDoctorA, `/tipos-tratamiento/${id}`, { activo: false })
        .expect(200);

      const respuesta = await getCon(sesionRecepcion, `/tipos-tratamiento/${id}`)
        .expect(200);

      expect(respuesta.body.activo).toBe(false);
      expect(respuesta.body.precioBase).toBe('321.00');
    });

    it('la fila sobrevive en la base: se desactiva, no se borra', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Fila viva') });

      await patchCon(sesionDoctorA, `/tipos-tratamiento/${id}`, { activo: false })
        .expect(200);

      const fila = await prisma.tipoTratamiento.findUnique({ where: { id } });

      expect(fila).not.toBeNull();
      expect(fila?.activo).toBe(false);
    });

    it('?activo=false devuelve los retirados y ?activo=true no', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Filtro baja') });

      await patchCon(sesionDoctorA, `/tipos-tratamiento/${id}`, { activo: false })
        .expect(200);

      const retirados = await getCon(
        sesionDoctorA,
        `/tipos-tratamiento?doctorId=${doctorA}&activo=false&tamanoPagina=100`,
      ).expect(200);
      const activos = await getCon(
        sesionDoctorA,
        `/tipos-tratamiento?doctorId=${doctorA}&activo=true&tamanoPagina=100`,
      ).expect(200);

      const idsRetirados = retirados.body.items.map((i: { id: string }) => i.id);
      const idsActivos = activos.body.items.map((i: { id: string }) => i.id);

      expect(idsRetirados).toContain(id);
      expect(idsActivos).not.toContain(id);
      // Y ninguno de los devueltos por ?activo=false esta activo.
      for (const item of retirados.body.items) {
        expect(item.activo).toBe(false);
      }
    });

    it('?activo=false NO se comporta como "sin filtro"', async () => {
      // La trampa que evita el @Transform explicito: con @Type(() => Boolean) la
      // cadena "false" seria `true` y este listado devolveria los activos.
      const respuesta = await getCon(
        sesionDoctorA,
        `/tipos-tratamiento?doctorId=${doctorA}&activo=false&tamanoPagina=100`,
      ).expect(200);

      for (const item of respuesta.body.items) {
        expect(item.activo).toBe(false);
      }
    });

    it('un tratamiento retirado se puede REACTIVAR', async () => {
      // Sin esto, un doctor que se equivoca al retirar tendria que crear un
      // duplicado con otro nombre.
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Reactivable') });

      await patchCon(sesionDoctorA, `/tipos-tratamiento/${id}`, { activo: false })
        .expect(200);
      const respuesta = await patchCon(
        sesionDoctorA,
        `/tipos-tratamiento/${id}`,
        { activo: true },
      ).expect(200);

      expect(respuesta.body.activo).toBe(true);
    });

    it('desactivar dos veces es idempotente', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Idempotente') });

      await patchCon(sesionDoctorA, `/tipos-tratamiento/${id}`, { activo: false })
        .expect(200);
      const segunda = await patchCon(
        sesionDoctorA,
        `/tipos-tratamiento/${id}`,
        { activo: false },
      ).expect(200);

      expect(segunda.body.activo).toBe(false);
    });

    it('retirar NO altera nombre, precio ni duracion', async () => {
      const nombre = nombreUnico('Intacto al retirar');
      const id = await alta(sesionDoctorA, {
        nombre,
        precioBase: '444.44',
        duracionMinutos: 75,
      });

      const respuesta = await patchCon(sesionDoctorA, `/tipos-tratamiento/${id}`, {
        activo: false,
      }).expect(200);

      expect(respuesta.body.nombre).toBe(nombre);
      expect(respuesta.body.precioBase).toBe('444.44');
      expect(respuesta.body.duracionMinutos).toBe(75);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 7 — Exactitud monetaria
  // -------------------------------------------------------------------------
  describe('7. Exactitud monetaria', () => {
    it('conserva los importes al centavo, incluidos los que rompen los flotantes', async () => {
      // Este precio se copia despues en las lineas de un presupuesto, donde la
      // suma tiene que cuadrar. Ningun flotante toca este camino.
      const casos: Array<[string, string]> = [
        ['0.10', '0.10'],
        ['0.20', '0.20'],
        ['19.99', '19.99'],
        ['0.01', '0.01'],
        // Se normaliza a dos decimales, no se pierde el medio bolivar.
        ['150.5', '150.50'],
        // Cero es valido: una primera consulta gratuita es un tratamiento real.
        ['0', '0.00'],
        // Justo el techo de DECIMAL(10,2).
        ['99999999.99', '99999999.99'],
      ];

      for (const [enviado, esperado] of casos) {
        const respuesta = await postCon(
          sesionDoctorA,
          '/tipos-tratamiento',
          cuerpoAlta({
            nombre: nombreUnico(`Importe ${enviado}`),
            precioBase: enviado,
          }),
        ).expect(201);

        expect(respuesta.body.precioBase).toBe(esperado);
      }
    });

    it('el precio viaja como CADENA, nunca como numero JSON', async () => {
      // Devolverlo como numero le pasaria al cliente el mismo problema de
      // redondeo que el servidor se ha tomado la molestia de evitar.
      const id = await alta(sesionDoctorA, {
        nombre: nombreUnico('Tipo cadena'),
        precioBase: '19.99',
      });

      const respuesta = await getCon(sesionDoctorA, `/tipos-tratamiento/${id}`)
        .expect(200);

      expect(typeof respuesta.body.precioBase).toBe('string');
    });

    it('el precio sobrevive intacto a una actualizacion de otro campo', async () => {
      const id = await alta(sesionDoctorA, {
        nombre: nombreUnico('Precio estable'),
        precioBase: '0.03',
      });

      const respuesta = await patchCon(sesionDoctorA, `/tipos-tratamiento/${id}`, {
        duracionMinutos: 90,
      }).expect(200);

      expect(respuesta.body.precioBase).toBe('0.03');
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 8 — Normalizacion del nombre
  // -------------------------------------------------------------------------
  describe('8. Normalizacion del nombre', () => {
    it('recorta los extremos y colapsa los espacios internos', async () => {
      const respuesta = await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: '   Corona   de    porcelana   ' }),
      ).expect(201);

      expect(respuesta.body.nombre).toBe('Corona de porcelana');
    });

    it('el mismo nombre con distinto espaciado CHOCA con la clave unica: 409', async () => {
      // Es lo que hace que la restriccion signifique algo: sin normalizar,
      // "Profilaxis" y "Profilaxis " serian dos entradas gemelas del catalogo,
      // visualmente indistinguibles para el odontologo.
      const nombre = nombreUnico('Profilaxis espaciada');

      await postCon(sesionDoctorA, '/tipos-tratamiento', cuerpoAlta({ nombre }))
        .expect(201);

      await postCon(
        sesionDoctorA,
        '/tipos-tratamiento',
        cuerpoAlta({ nombre: `   ${nombre.replace(' ', '   ')}   ` }),
      ).expect(409);
    });

    it('la normalizacion tambien se aplica al actualizar', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Antes') });

      const respuesta = await patchCon(sesionDoctorA, `/tipos-tratamiento/${id}`, {
        nombre: '  Despues   normalizado  ',
      }).expect(200);

      expect(respuesta.body.nombre).toBe('Despues normalizado');
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 9 — Listado y paginacion
  // -------------------------------------------------------------------------
  describe('9. Listado y paginacion', () => {
    it('devuelve la forma de pagina del sistema', async () => {
      const respuesta = await getCon(sesionRecepcion, '/tipos-tratamiento')
        .expect(200);

      expect(respuesta.body).toHaveProperty('items');
      expect(respuesta.body).toHaveProperty('total');
      expect(respuesta.body).toHaveProperty('pagina');
      expect(respuesta.body).toHaveProperty('tamanoPagina');
      expect(respuesta.body).toHaveProperty('totalPaginas');
    });

    it('ordena el catalogo alfabeticamente por nombre', async () => {
      // Un catalogo se lee buscando un tratamiento concreto, no viendo cual se
      // creo antes. Es la diferencia con los listados cronologicos del sistema.
      const respuesta = await getCon(
        sesionRecepcion,
        '/tipos-tratamiento?tamanoPagina=100',
      ).expect(200);

      const nombres = respuesta.body.items.map(
        (i: { nombre: string }) => i.nombre,
      );
      const ordenados = [...nombres].sort((a: string, b: string) =>
        a < b ? -1 : a > b ? 1 : 0,
      );

      expect(nombres).toEqual(ordenados);
    });

    it('respeta el tamano de pagina pedido', async () => {
      const respuesta = await getCon(sesionRecepcion, '/tipos-tratamiento?tamanoPagina=2')
        .expect(200);

      expect(respuesta.body.items.length).toBeLessThanOrEqual(2);
      expect(respuesta.body.tamanoPagina).toBe(2);
    });

    it('una pagina fuera de rango devuelve una lista vacia, no un error', async () => {
      const respuesta = await getCon(
        sesionRecepcion,
        '/tipos-tratamiento?pagina=9999',
      ).expect(200);

      expect(respuesta.body.items).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 10 — Portada del tratamiento (imagen_url)
  // -------------------------------------------------------------------------
  /*
    La portada reutiliza la subida del portal: misma verificacion por firma,
    mismo almacen con sus barreras, otra carpeta. Lo que esta suite certifica es
    lo propio del catalogo: quien puede subir (el dueno, y nadie mas), que la
    ruta cae en `uploads/tratamientos`, que se sirve, y que el CHECK de la columna
    rechaza cualquier otra cosa.
  */
  describe('10. Portada del tratamiento', () => {
    /** 512 bytes que empiezan por la firma PNG: suficiente para el VO. */
    const PNG = Buffer.alloc(512);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(PNG, 0);
    const PDF = Buffer.alloc(512);
    Buffer.from('%PDF-1.7').copy(PDF, 0);

    const escritas: string[] = [];

    const subir = (
      sesion: Sesion,
      id: string,
      contenido: Buffer,
      mime = 'image/png',
    ): request.Test =>
      request(app.getHttpServer())
        .post(`/tipos-tratamiento/${id}/imagen`)
        .set('Cookie', conSesion(sesion))
        .set('x-csrf-token', sesion.csrf)
        .attach('imagen', contenido, { filename: 'portada.png', contentType: mime });

    afterAll(async () => {
      // Los archivos no estan en la base: la limpieza de filas no los alcanza.
      for (const ruta of escritas) {
        const archivo = join(CARPETA_DE_TRATAMIENTOS, basename(ruta));
        if (existsSync(archivo)) {
          await unlink(archivo);
        }
      }
    });

    it('un tratamiento nace sin portada: imagenUrl es null', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Sin foto') });

      const res = await getCon(sesionDoctorA, `/tipos-tratamiento/${id}`).expect(
        200,
      );
      expect(res.body).toHaveProperty('imagenUrl', null);
    });

    it('el dueno sube la portada: ruta en uploads/tratamientos, y se sirve', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Con foto') });

      const res = await subir(sesionDoctorA, id, PNG).expect(200);
      const ruta = res.body.imagenUrl as string;
      escritas.push(ruta);

      expect(ruta).toMatch(
        new RegExp(
          `^${PREFIJO_PUBLICO_DE_TRATAMIENTOS}/[0-9a-f-]{36}\.png$`,
          'u',
        ),
      );
      expect(existsSync(join(CARPETA_DE_TRATAMIENTOS, basename(ruta)))).toBe(
        true,
      );

      const servida = await request(app.getHttpServer()).get(ruta).expect(200);
      expect(Buffer.compare(servida.body as Buffer, PNG)).toBe(0);

      // Y el listado la publica: es lo que pinta la tarjeta del catalogo.
      const lista = await getCon(
        sesionRecepcion,
        `/tipos-tratamiento?tamanoPagina=100`,
      ).expect(200);
      const enLista = (
        lista.body.items as Array<{ id: string; imagenUrl: string | null }>
      ).find((t) => t.id === id);
      expect(enLista?.imagenUrl).toBe(ruta);
    });

    it('sustituirla borra el archivo anterior del disco', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Sustituir') });

      const primera = (await subir(sesionDoctorA, id, PNG).expect(200)).body
        .imagenUrl as string;
      const segunda = (await subir(sesionDoctorA, id, PNG).expect(200)).body
        .imagenUrl as string;
      escritas.push(primera, segunda);

      expect(segunda).not.toBe(primera);
      expect(existsSync(join(CARPETA_DE_TRATAMIENTOS, basename(primera)))).toBe(
        false,
      );
    });

    it('otro odontologo NO sube la portada de un tratamiento ajeno: 403', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Ajena') });

      await subir(sesionDoctorB, id, PNG).expect(403);

      const enBase = await prisma.tipoTratamiento.findUnique({ where: { id } });
      expect(enBase?.imagenUrl).toBeNull();
    });

    it('recepcion y administracion no gestionan portadas del catalogo: 403', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Rol') });

      await subir(sesionRecepcion, id, PNG).expect(403);
      await subir(sesionAdmin, id, PNG).expect(403);
    });

    it('un PDF declarado como image/png lo detiene la firma: 400', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Firma') });

      await subir(sesionDoctorA, id, PDF).expect(400);

      // El texto que llega es el generico de los 400 (ver la misma prueba en
      // servicios-portal): lo que se certifica es que no se escribio nada.
      const enBase = await prisma.tipoTratamiento.findUnique({ where: { id } });
      expect(enBase?.imagenUrl).toBeNull();
    });

    it('DELETE /:id/imagen la retira y deja el tratamiento', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Quitar') });
      const ruta = (await subir(sesionDoctorA, id, PNG).expect(200)).body
        .imagenUrl as string;
      escritas.push(ruta);

      const res = await request(app.getHttpServer())
        .delete(`/tipos-tratamiento/${id}/imagen`)
        .set('Cookie', conSesion(sesionDoctorA))
        .set('x-csrf-token', sesionDoctorA.csrf)
        .expect(200);

      expect(res.body.imagenUrl).toBeNull();
      expect(res.body.id).toBe(id);
      expect(existsSync(join(CARPETA_DE_TRATAMIENTOS, basename(ruta)))).toBe(
        false,
      );
    });

    it('el CHECK de la columna rechaza una URL externa o una ruta del portal', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Check') });

      for (const ajena of [
        'https://ajeno.example/pixel.png',
        '/uploads/servicios/x.png',
      ]) {
        await expect(
          prisma.tipoTratamiento.update({
            where: { id },
            data: { imagenUrl: ajena },
          }),
        ).rejects.toThrow(/chk_tratamiento_imagen_es_local/u);
      }
    });

    it('editar el precio no pisa la portada', async () => {
      const id = await alta(sesionDoctorA, { nombre: nombreUnico('Precio') });
      const ruta = (await subir(sesionDoctorA, id, PNG).expect(200)).body
        .imagenUrl as string;
      escritas.push(ruta);

      const res = await patchCon(sesionDoctorA, `/tipos-tratamiento/${id}`, {
        precioBase: '199.90',
      }).expect(200);

      expect(res.body.imagenUrl).toBe(ruta);
    });
  });
});
