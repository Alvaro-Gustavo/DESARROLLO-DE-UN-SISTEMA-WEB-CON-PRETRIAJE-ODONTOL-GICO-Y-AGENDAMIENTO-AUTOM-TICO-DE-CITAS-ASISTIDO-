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
 * Pruebas E2E del modulo de Presupuestos.
 *
 * Tres bloques son los que justifican la suite, porque comprueban cosas que no
 * se ven leyendo un 201:
 *
 *   BLOQUE 4 — la aritmetica monetaria es EXACTA. Se emiten presupuestos con los
 *   importes que rompen los flotantes y se comprueba el total al centavo.
 *
 *   BLOQUE 5 — la creacion es ATOMICA. Se envia un presupuesto cuya segunda
 *   linea referencia un tratamiento inexistente y se verifica, consultando la
 *   base, que NO quedo ninguna cabecera huerfana. Sin transaccion quedaria una
 *   fila valida para el motor que representa una oferta de importe cero.
 *
 *   BLOQUE 7 — el vencimiento se DERIVA del reloj. Se envejece la fecha por SQL
 *   y se comprueba que la API pasa a decir VENCIDO aunque la columna `estado`
 *   siga diciendo ENVIADO, y que aceptarlo deja de ser posible.
 *
 * Igual que las otras suites, se neutraliza el almacen del throttler; el rate
 * limiting queda fuera de cobertura como hueco conocido.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.pre.admin@duodent.test';
const EMAIL_RECEPCION = 'e2e.pre.recepcion@duodent.test';
const EMAIL_ODONTOLOGO_A = 'e2e.pre.odontologo.a@duodent.test';
const EMAIL_ODONTOLOGO_B = 'e2e.pre.odontologo.b@duodent.test';
/** Rol ODONTOLOGO pero SIN fila en `doctores`: la distincion ROL / PERFIL. */
const EMAIL_SIN_PERFIL = 'e2e.pre.odontologo.sinperfil@duodent.test';
const EMAIL_PACIENTE = 'e2e.pre.paciente@duodent.test';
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

describe('Presupuestos (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;

  const ids: Record<string, string> = {};
  let doctorA: string;
  let doctorB: string;
  let pacienteId: string;
  let tratamiento1: string;
  let tratamiento2: string;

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

    await verificarMigracionAplicada();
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
        numeroColegiatura: 'PRE-1111',
      },
    });
    doctorA = dA.id;

    const dB = await prisma.doctor.create({
      data: {
        usuarioId: ids[EMAIL_ODONTOLOGO_B],
        especialidad: 'CIRUGIA_ORAL',
        numeroColegiatura: 'PRE-2222',
      },
    });
    doctorB = dB.id;

    const pac = await prisma.paciente.create({
      data: {
        usuarioId: ids[EMAIL_PACIENTE],
        responsableUsuarioId: ids[EMAIL_PACIENTE],
        nombreCompleto: 'Paciente De Presupuestos',
        fechaNacimiento: new Date('1991-02-11T00:00:00.000Z'),
        telefonoContacto: null,
      },
    });
    pacienteId = pac.id;

    // Las sesiones se abren ANTES que los tratamientos, y el orden importa: el
    // catalogo ya no se escribe con prisma.create, se da de alta por la API, y
    // para eso hace falta el token del odontologo dueño.
    sesionAdmin = await sesionDe(EMAIL_ADMIN);
    sesionRecepcion = await sesionDe(EMAIL_RECEPCION);
    sesionDoctorA = await sesionDe(EMAIL_ODONTOLOGO_A);
    sesionDoctorB = await sesionDe(EMAIL_ODONTOLOGO_B);
    sesionSinPerfil = await sesionDe(EMAIL_SIN_PERFIL);
    sesionPaciente = await sesionDe(EMAIL_PACIENTE);

    // Los dos tratamientos se crean POR LA API, no con prisma.create.
    //
    // Antes esta suite se los fabricaba directamente en la base porque el modulo
    // de catalogo no existia. El atajo dejaba un hueco serio justo en la suite
    // que mas depende de los precios: la fixture podia llevar un `precioBase`
    // que ningun value object habia visto —negativo, con tres decimales, por
    // encima del techo de DECIMAL(10,2)— y los bloques de aritmetica monetaria
    // seguian en verde sobre un catalogo imposible. Ahora el precio cruza
    // `Dinero` al darse de alta, igual que cruzara al presupuestarse.
    //
    // Ambos salen en el catalogo de doctorA porque el endpoint resuelve el dueño
    // desde el token y no acepta `doctorId` en el cuerpo.
    tratamiento1 = await altaDeTratamiento(sesionDoctorA, {
      nombre: 'Obturacion simple',
      precioBase: '150.00',
      duracionMinutos: 45,
    });

    tratamiento2 = await altaDeTratamiento(sesionDoctorA, {
      nombre: 'Endodoncia unirradicular',
      precioBase: '750.00',
      duracionMinutos: 90,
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
   * Precondicion explicita: sin la columna `fecha_vencimiento` el bloque del
   * vencimiento fallaria con errores de Prisma desconcertantes en vez de decir
   * que falta una migracion.
   */
  async function verificarMigracionAplicada(): Promise<void> {
    const columnas = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
        FROM information_schema.columns
       WHERE table_name = 'presupuestos'
         AND column_name = 'fecha_vencimiento'
    `;

    if (columnas.length === 0) {
      throw new Error(
        'ABORTADO: falta la columna presupuestos.fecha_vencimiento en ' +
          'duodent_test. Aplique la migracion 20260916150000_presupuesto_vencimiento ' +
          'con: npx prisma migrate deploy',
      );
    }
  }

  /**
   * Orden obligatorio por las FK, todas ON DELETE RESTRICT:
   * presupuesto_items -> presupuestos -> tipos_tratamiento ->
   * doctores/pacientes -> refresh_tokens -> usuarios.
   *
   * A diferencia de Fichas Clinicas, aqui no hay que desactivar triggers:
   * `presupuestos` NO es un ledger inmutable, y esa diferencia es intencional —
   * un presupuesto es un documento comercial, no el testimonio de un acto medico.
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

    const presupuestos = await prisma.presupuesto.findMany({
      where: {
        OR: [
          { doctorId: { in: idsDoctores } },
          { pacienteId: { in: idsPacientes } },
        ],
      },
      select: { id: true },
    });
    const idsPresupuestos = presupuestos.map((p) => p.id);

    await prisma.presupuestoItem.deleteMany({
      where: { presupuestoId: { in: idsPresupuestos } },
    });
    await prisma.presupuesto.deleteMany({
      where: { id: { in: idsPresupuestos } },
    });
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

  /**
   * Da de alta un tratamiento en el catalogo del odontologo de la sesion.
   *
   * El `.expect(201)` no es decorativo: detiene la suite aqui, con el error real
   * del catalogo a la vista, en vez de dejar que un `tratamiento1` indefinido
   * produzca un 400 desconcertante doscientas lineas mas abajo.
   */
  async function altaDeTratamiento(
    sesion: Sesion,
    cuerpo: Record<string, unknown>,
  ): Promise<string> {
    const respuesta = await request(app.getHttpServer())
      .post('/tipos-tratamiento')
      .set('Cookie', conSesion(sesion))
      .set('x-csrf-token', sesion.csrf)
      .send(cuerpo)
      .expect(201);

    return respuesta.body.id as string;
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

  /** Emite un presupuesto del doctor A con una linea de 150.00 x 1. */
  async function emitirDeA(
    items: Array<Record<string, unknown>> = [
      { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '150.00' },
    ],
  ): Promise<string> {
    const res = await postCon(sesionDoctorA, '/presupuestos', {
      pacienteId,
      items,
    });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }

  /** Emite y envia, dejandolo listo para aceptar o rechazar. */
  async function emitirYEnviar(): Promise<string> {
    const id = await emitirDeA();
    const enviado = await patchCon(sesionDoctorA, `/presupuestos/${id}/estado`, {
      estado: 'ENVIADO',
    });
    expect(enviado.status).toBe(200);
    return id;
  }

  // -------------------------------------------------------------------------
  // BLOQUE 1 — Autenticacion
  // -------------------------------------------------------------------------
  describe('1. Autenticacion', () => {
    it('sin token, el listado responde 401', async () => {
      await request(app.getHttpServer()).get('/presupuestos').expect(401);
    });

    it('sin token, emitir responde 401', async () => {
      await request(app.getHttpServer())
        .post('/presupuestos')
        .send({ pacienteId, items: [] })
        .expect(401);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 2 — Restricciones de rol
  // -------------------------------------------------------------------------
  describe('2. Restricciones de rol', () => {
    it('RECEPCIONISTA no puede emitir: no es un juicio clinico suyo', async () => {
      const res = await postCon(sesionRecepcion, '/presupuestos', {
        pacienteId,
        items: [
          { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '150.00' },
        ],
      });
      expect(res.status).toBe(403);
    });

    it('SUPERADMIN tampoco puede emitir: administra, no planifica tratamientos', async () => {
      const res = await postCon(sesionAdmin, '/presupuestos', {
        pacienteId,
        items: [
          { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '150.00' },
        ],
      });
      expect(res.status).toBe(403);
    });

    it('ODONTOLOGO con rol pero SIN perfil de doctor recibe 403 explicado', async () => {
      const res = await postCon(sesionSinPerfil, '/presupuestos', {
        pacienteId,
        items: [
          { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '150.00' },
        ],
      });
      expect(res.status).toBe(403);
      expect(String(res.body.message)).toMatch(/perfil de doctor/iu);
    });

    it('RECEPCIONISTA SI puede leer: es quien cobra y hace seguimiento', async () => {
      // Contraste deliberado con Fichas Clinicas, donde recepcion queda fuera:
      // un presupuesto es un documento comercial, no un diagnostico.
      const res = await getCon(sesionRecepcion, '/presupuestos');
      expect(res.status).toBe(200);
    });

    /*
      POLITICA CAMBIADA EL 2026-09-25. Antes el listado devolvia 403 a este rol.
      Ahora el paciente lee las ofertas hechas A EL —el Portal lo necesita— y la
      garantia que hay que sostener es el aislamiento, no la negacion.

      SOLO SE ABRIO EL LISTADO: `GET /:id` y las transiciones de estado siguen
      siendo del personal. Eso no se comprueba aqui porque en este punto del
      suite todavia no existe ningun presupuesto, y un 404 sobre un id
      inexistente no distinguiria "rol rechazado" de "no encontrado" — seria una
      prueba que no prueba nada.
    */
    it('PACIENTE lee sus presupuestos y NO los de otros', async () => {
      const propios = await getCon(sesionPaciente, '/presupuestos').expect(200);

      for (const presupuesto of propios.body.items) {
        expect(presupuesto.pacienteId).toBe(pacienteId);
      }

      /*
        Pedir el expediente de otro no cambia nada: el `pacienteId` del query
        string se descarta y se impone el del token. Sin esto, esta URL
        expondria cuanto se le cobro a cualquier paciente de la clinica.
      */
      const ajenos = await getCon(
        sesionPaciente,
        '/presupuestos?pacienteId=99999999-9999-4999-8999-999999999999',
      ).expect(200);

      for (const presupuesto of ajenos.body.items) {
        expect(presupuesto.pacienteId).toBe(pacienteId);
      }
      expect(ajenos.body.total).toBe(propios.body.total);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 3 — Emision
  // -------------------------------------------------------------------------
  describe('3. Emision de presupuestos', () => {
    it('un ODONTOLOGO emite y recibe 201 con el presupuesto en BORRADOR', async () => {
      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId,
        items: [
          { tipoTratamientoId: tratamiento1, cantidad: 2, precioUnitario: '150.00' },
        ],
      });

      expect(res.status).toBe(201);
      expect(res.body.estado).toBe('BORRADOR');
      expect(res.body.estadoAlmacenado).toBe('BORRADOR');
      // Un borrador no se ha ofrecido a nadie: no puede caducar.
      expect(res.body.fechaVencimiento).toBeNull();
      expect(res.body.vencido).toBe(false);
      expect(res.body.items).toHaveLength(1);
    });

    it('el doctor emisor sale del token, no del cuerpo', async () => {
      const id = await emitirDeA();
      const res = await getCon(sesionDoctorA, `/presupuestos/${id}`);

      expect(res.body.doctorId).toBe(doctorA);
      expect(res.body.doctorId).not.toBe(doctorB);
    });

    it('enviar doctorId en el cuerpo se rechaza de plano', async () => {
      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId,
        doctorId: doctorB,
        items: [
          { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '150.00' },
        ],
      });
      expect(res.status).toBe(400);
    });

    it('enviar un total en el cuerpo se rechaza: el total se calcula', async () => {
      // Aceptarlo permitiria mandar un total que no cuadra con lo que se cobra.
      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId,
        total: '1.00',
        items: [
          { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '150.00' },
        ],
      });
      expect(res.status).toBe(400);
    });

    it('enviar un estado en el cuerpo se rechaza: nace BORRADOR siempre', async () => {
      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId,
        estado: 'ACEPTADO',
        items: [
          { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '150.00' },
        ],
      });
      expect(res.status).toBe(400);
    });

    it('el precio del item NO se lee del tipo de tratamiento: es una foto', async () => {
      // precioBase de tratamiento1 es 150.00, pero el presupuesto congela 99.00.
      // Subir la tarifa manana no puede alterar una oferta ya hecha.
      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId,
        items: [
          { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '99.00' },
        ],
      });

      expect(res.status).toBe(201);
      expect(res.body.items[0].precioUnitario).toBe('99.00');
      expect(res.body.total).toBe('99.00');
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 4 — PRUEBA DE FUEGO: aritmetica monetaria exacta
  // -------------------------------------------------------------------------
  describe('4. Aritmetica monetaria exacta', () => {
    it('el caso que rompe los flotantes da el resultado correcto', async () => {
      // 0.1 + 0.2 !== 0.3 en coma flotante. Aqui tiene que dar 0.30 exacto.
      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId,
        items: [
          { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '0.10' },
          { tipoTratamientoId: tratamiento2, cantidad: 1, precioUnitario: '0.20' },
        ],
      });

      expect(res.status).toBe(201);
      expect(res.body.total).toBe('0.30');
    });

    it('precio con decimales por cantidad da el subtotal exacto', async () => {
      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId,
        items: [
          { tipoTratamientoId: tratamiento1, cantidad: 3, precioUnitario: '19.99' },
        ],
      });

      expect(res.body.items[0].subtotal).toBe('59.97');
      expect(res.body.total).toBe('59.97');
    });

    it('el total es la suma exacta de varias lineas', async () => {
      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId,
        items: [
          { tipoTratamientoId: tratamiento1, cantidad: 2, precioUnitario: '150.00' },
          { tipoTratamientoId: tratamiento2, cantidad: 1, precioUnitario: '75.50' },
          { tipoTratamientoId: tratamiento1, cantidad: 3, precioUnitario: '19.99' },
        ],
      });

      // 300.00 + 75.50 + 59.97
      expect(res.body.total).toBe('435.47');
    });

    it('los importes viajan como CADENA, nunca como numero JSON', async () => {
      // Devolverlos como number entregaria al cliente el mismo problema de
      // redondeo que el servidor se ha tomado la molestia de evitar.
      const id = await emitirDeA();
      const res = await getCon(sesionDoctorA, `/presupuestos/${id}`);

      expect(typeof res.body.total).toBe('string');
      expect(typeof res.body.items[0].precioUnitario).toBe('string');
      expect(typeof res.body.items[0].subtotal).toBe('string');
    });

    it('el importe sobrevive intacto al viaje de ida y vuelta por la base', async () => {
      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId,
        items: [
          { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '99999999.99' },
        ],
      });
      expect(res.status).toBe(201);

      const leido = await getCon(sesionDoctorA, `/presupuestos/${res.body.id}`);
      expect(leido.body.items[0].precioUnitario).toBe('99999999.99');
      expect(leido.body.total).toBe('99999999.99');
    });

    it('un decimal suelto se normaliza a dos digitos', async () => {
      // '150.5' son 15050 centavos, no 1505: el error tipico al parsear a mano.
      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId,
        items: [
          { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '150.5' },
        ],
      });

      expect(res.body.total).toBe('150.50');
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 5 — PRUEBA DE FUEGO: atomicidad de la creacion
  // -------------------------------------------------------------------------
  describe('5. Atomicidad de la creacion', () => {
    it('si una linea referencia un tratamiento inexistente, NO se crea nada', async () => {
      const antes = await prisma.presupuesto.count({ where: { doctorId: doctorA } });

      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId,
        items: [
          // Esta primera linea es perfectamente valida.
          { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '150.00' },
          // Esta segunda hace fallar la escritura.
          { tipoTratamientoId: UUID_INEXISTENTE, cantidad: 1, precioUnitario: '75.00' },
        ],
      });

      expect(res.status).toBe(404);

      // La comprobacion decisiva: sin transaccion, la cabecera y la primera
      // linea ya estarian escritas, dejando una oferta a medias que el motor
      // considera valida.
      const despues = await prisma.presupuesto.count({
        where: { doctorId: doctorA },
      });
      expect(despues).toBe(antes);
    });

    it('tampoco quedan lineas huerfanas tras el fallo', async () => {
      const huerfanas = await prisma.presupuestoItem.count({
        where: { tipoTratamientoId: UUID_INEXISTENTE },
      });
      expect(huerfanas).toBe(0);
    });

    it('un paciente inexistente tampoco deja rastro', async () => {
      const antes = await prisma.presupuesto.count({ where: { doctorId: doctorA } });

      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId: UUID_INEXISTENTE,
        items: [
          { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '150.00' },
        ],
      });

      expect(res.status).toBe(404);
      expect(
        await prisma.presupuesto.count({ where: { doctorId: doctorA } }),
      ).toBe(antes);
    });

    it('el error no filtra nombres de tabla, columna ni constraint', async () => {
      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId: UUID_INEXISTENTE,
        items: [
          { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '150.00' },
        ],
      });

      expect(JSON.stringify(res.body)).not.toMatch(
        /presupuesto_items|presupuestos_|_fkey|prisma/iu,
      );
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 6 — Maquina de estados y separacion de funciones
  // -------------------------------------------------------------------------
  describe('6. Maquina de estados', () => {
    it('el odontologo que lo emitio puede enviarlo, y eso fija la vigencia', async () => {
      const id = await emitirDeA();
      const res = await patchCon(sesionDoctorA, `/presupuestos/${id}/estado`, {
        estado: 'ENVIADO',
      });

      expect(res.status).toBe(200);
      expect(res.body.estado).toBe('ENVIADO');
      expect(res.body.fechaVencimiento).not.toBeNull();
      expect(new Date(res.body.fechaVencimiento).getTime()).toBeGreaterThan(
        Date.now(),
      );
    });

    it('OTRO odontologo no puede enviar un presupuesto ajeno', async () => {
      const id = await emitirDeA();
      const res = await patchCon(sesionDoctorB, `/presupuestos/${id}/estado`, {
        estado: 'ENVIADO',
      });

      // 403 y no 404: el doctor B ya puede LEER este presupuesto, asi que
      // ocultar su existencia no protegeria nada.
      expect(res.status).toBe(403);
    });

    it('recepcion no puede enviar: enviar es del emisor', async () => {
      const id = await emitirDeA();
      const res = await patchCon(sesionRecepcion, `/presupuestos/${id}/estado`, {
        estado: 'ENVIADO',
      });
      expect(res.status).toBe(403);
    });

    it('recepcion SI registra la aceptacion del paciente', async () => {
      const id = await emitirYEnviar();
      const res = await patchCon(sesionRecepcion, `/presupuestos/${id}/estado`, {
        estado: 'ACEPTADO',
      });

      expect(res.status).toBe(200);
      expect(res.body.estado).toBe('ACEPTADO');
    });

    it('el odontologo emisor NO puede aceptar su propio presupuesto', async () => {
      // Control interno: quien fija el precio no declara que el cliente lo acepto.
      const id = await emitirYEnviar();
      const res = await patchCon(sesionDoctorA, `/presupuestos/${id}/estado`, {
        estado: 'ACEPTADO',
      });
      expect(res.status).toBe(403);
    });

    it('recepcion registra tambien el rechazo', async () => {
      const id = await emitirYEnviar();
      const res = await patchCon(sesionRecepcion, `/presupuestos/${id}/estado`, {
        estado: 'RECHAZADO',
      });

      expect(res.status).toBe(200);
      expect(res.body.estado).toBe('RECHAZADO');
    });

    it('no se puede aceptar un BORRADOR: no se ha ofrecido todavia', async () => {
      const id = await emitirDeA();
      const res = await patchCon(sesionRecepcion, `/presupuestos/${id}/estado`, {
        estado: 'ACEPTADO',
      });
      expect(res.status).toBe(409);
    });

    it('un presupuesto ya aceptado no admite mas cambios', async () => {
      const id = await emitirYEnviar();
      await patchCon(sesionRecepcion, `/presupuestos/${id}/estado`, {
        estado: 'ACEPTADO',
      });

      const res = await patchCon(sesionRecepcion, `/presupuestos/${id}/estado`, {
        estado: 'RECHAZADO',
      });
      expect(res.status).toBe(409);
    });

    it('reenviar el mismo estado es idempotente', async () => {
      const id = await emitirYEnviar();
      const res = await patchCon(sesionDoctorA, `/presupuestos/${id}/estado`, {
        estado: 'ENVIADO',
      });
      expect(res.status).toBe(200);
      expect(res.body.estado).toBe('ENVIADO');
    });

    it('pedir la transicion a VENCIDO se rechaza: se deriva, no se escribe', async () => {
      const id = await emitirYEnviar();
      const res = await patchCon(sesionRecepcion, `/presupuestos/${id}/estado`, {
        estado: 'VENCIDO',
      });
      expect(res.status).toBe(409);
    });

    it('la respuesta publica las transiciones legales desde el estado actual', async () => {
      const id = await emitirDeA();
      const res = await getCon(sesionDoctorA, `/presupuestos/${id}`);

      expect(res.body.transicionesPermitidas).toEqual(['ENVIADO']);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 7 — PRUEBA DE FUEGO: el vencimiento se deriva del reloj
  // -------------------------------------------------------------------------
  describe('7. Vencimiento derivado', () => {
    /**
     * Envejece el presupuesto ENTERO por SQL para no esperar treinta dias.
     *
     * MUEVE `creado_en` ADEMAS DE `fecha_vencimiento`, y no es un rodeo para
     * contentar al motor: es lo que hace que el escenario sea real.
     *
     * La primera version de este helper solo retrasaba la vigencia un dia,
     * dejando la fila creada hace segundos. El CHECK
     * `chk_vencimiento_posterior_creacion` la rechazo, y tenia razon: un
     * presupuesto creado hoy cuya vigencia termino ayer es un estado que el
     * sistema NO PUEDE PRODUCIR —la vigencia se calcula siempre como
     * `ahora + 30 dias`—. El test estaba simulando algo imposible, asi que no
     * probaba el caso que decia probar.
     *
     * Un presupuesto realmente vencido es uno VIEJO cuya ventana transcurrio.
     * Eso es lo que se construye aqui: creado hace 60 dias, vigencia terminada
     * hace 30.
     */
    async function envejecer(id: string): Promise<void> {
      await prisma.$executeRawUnsafe(
        `UPDATE "presupuestos"
            SET "creado_en"         = now() - interval '60 days',
                "fecha_vencimiento" = now() - interval '30 days'
          WHERE "id" = $1::uuid`,
        id,
      );
    }

    it('el CHECK impide fabricar un vencimiento anterior a la creacion', async () => {
      // Deja constancia de por que `envejecer` mueve las dos columnas. Sin esta
      // restriccion, la base admitiria presupuestos que nacen caducados.
      const id = await emitirYEnviar();

      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE "presupuestos"
              SET "fecha_vencimiento" = "creado_en" - interval '1 second'
            WHERE "id" = $1::uuid`,
          id,
        ),
      ).rejects.toThrow(/chk_vencimiento_posterior_creacion|23514/u);
    });

    it('la API dice VENCIDO aunque la columna siga diciendo ENVIADO', async () => {
      const id = await emitirYEnviar();
      await envejecer(id);

      const res = await getCon(sesionDoctorA, `/presupuestos/${id}`);

      expect(res.status).toBe(200);
      expect(res.body.estado).toBe('VENCIDO');
      expect(res.body.vencido).toBe(true);

      // La distincion central del modulo: la fila NO se ha tocado.
      expect(res.body.estadoAlmacenado).toBe('ENVIADO');
      const fila = await prisma.presupuesto.findUnique({ where: { id } });
      expect(fila?.estado).toBe('ENVIADO');
    });

    it('un presupuesto vencido NO puede aceptarse', async () => {
      // Es la regla que hace que la fecha signifique algo. Sin ella, derivar
      // VENCIDO seria un adorno de la respuesta.
      const id = await emitirYEnviar();
      await envejecer(id);

      const res = await patchCon(sesionRecepcion, `/presupuestos/${id}/estado`, {
        estado: 'ACEPTADO',
      });

      expect(res.status).toBe(409);
    });

    it('un presupuesto vencido SI puede rechazarse', async () => {
      // Deliberado: dejar constancia de que el paciente declino es informacion
      // comercial util, y bloquearlo haria indistinguibles caducados y
      // rechazados en el historico.
      const id = await emitirYEnviar();
      await envejecer(id);

      const res = await patchCon(sesionRecepcion, `/presupuestos/${id}/estado`, {
        estado: 'RECHAZADO',
      });

      expect(res.status).toBe(200);
      expect(res.body.estado).toBe('RECHAZADO');
    });

    it('un BORRADOR con fecha pasada no vence: no se ha ofrecido a nadie', async () => {
      const id = await emitirDeA();
      await envejecer(id);

      const res = await getCon(sesionDoctorA, `/presupuestos/${id}`);
      expect(res.body.estado).toBe('BORRADOR');
      expect(res.body.vencido).toBe(false);
    });

    it('un ACEPTADO con fecha pasada no vence hacia atras', async () => {
      const id = await emitirYEnviar();
      await patchCon(sesionRecepcion, `/presupuestos/${id}/estado`, {
        estado: 'ACEPTADO',
      });
      await envejecer(id);

      const res = await getCon(sesionDoctorA, `/presupuestos/${id}`);
      expect(res.body.estado).toBe('ACEPTADO');
      expect(res.body.vencido).toBe(false);
    });

    it('el listado tambien refleja el estado vigente de cada fila', async () => {
      const id = await emitirYEnviar();
      await envejecer(id);

      const res = await getCon(
        sesionDoctorA,
        `/presupuestos?pacienteId=${pacienteId}&tamanoPagina=100`,
      );

      const fila = (
        res.body.items as Array<{ id: string; estado: string }>
      ).find((p) => p.id === id);

      expect(fila?.estado).toBe('VENCIDO');
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 8 — Aislamiento y lectura
  // -------------------------------------------------------------------------
  describe('8. Aislamiento y lectura', () => {
    it('un PACIENTE recibe 403 sobre un presupuesto suyo', async () => {
      const id = await emitirDeA();
      await getCon(sesionPaciente, `/presupuestos/${id}`).expect(403);
    });

    it('un presupuesto inexistente devuelve 404', async () => {
      await getCon(sesionDoctorA, `/presupuestos/${UUID_INEXISTENTE}`).expect(404);
    });

    it('el doctor B SI ve los presupuestos del doctor A: son documentos comerciales', async () => {
      // Contraste deliberado con Fichas Clinicas, donde cada doctor ve solo las
      // suyas. Aqui lo que se revela es un precio, no un diagnostico.
      const id = await emitirDeA();
      const res = await getCon(sesionDoctorB, `/presupuestos/${id}`);

      expect(res.status).toBe(200);
      expect(res.body.doctorId).toBe(doctorA);
    });

    it('el listado llega en orden cronologico inverso', async () => {
      const res = await getCon(
        sesionDoctorA,
        `/presupuestos?pacienteId=${pacienteId}&tamanoPagina=100`,
      );

      const fechas = (res.body.items as Array<{ creadoEn: string }>).map((p) =>
        new Date(p.creadoEn).getTime(),
      );
      expect(fechas).toEqual([...fechas].sort((a, b) => b - a));
    });

    it('filtrar por VENCIDO devuelve vacio: limitacion conocida y documentada', async () => {
      // El filtro llega al WHERE, que solo puede mirar la columna `estado`, y
      // esa columna nunca guarda VENCIDO. Es el precio del estado derivado.
      const res = await getCon(sesionDoctorA, '/presupuestos?estado=VENCIDO');

      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(0);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 9 — Validaciones de esquema
  // -------------------------------------------------------------------------
  describe('9. Validaciones de esquema', () => {
    const conItem = (item: Record<string, unknown>): Record<string, unknown> => ({
      pacienteId,
      items: [item],
    });

    it('rechaza un presupuesto sin lineas', async () => {
      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId,
        items: [],
      });
      expect(res.status).toBe(400);
    });

    it('rechaza un importe enviado como NUMERO JSON', async () => {
      // La validacion mas importante del bloque: un number ya habria pasado por
      // un flotante antes de que nadie pudiera opinar.
      const res = await postCon(
        sesionDoctorA,
        '/presupuestos',
        conItem({
          tipoTratamientoId: tratamiento1,
          cantidad: 1,
          precioUnitario: 150.0,
        }),
      );
      expect(res.status).toBe(400);
    });

    it.each(['150,00', '150.123', '-10.00', '1e5', 'abc', '', '.5'])(
      'rechaza el importe mal formado "%s"',
      async (precioUnitario) => {
        const res = await postCon(
          sesionDoctorA,
          '/presupuestos',
          conItem({ tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario }),
        );
        expect(res.status).toBe(400);
      },
    );

    it('el mensaje de importe invalido explica el formato esperado', async () => {
      const res = await postCon(
        sesionDoctorA,
        '/presupuestos',
        conItem({
          tipoTratamientoId: tratamiento1,
          cantidad: 1,
          precioUnitario: '150,00',
        }),
      );
      expect(String(res.body.message)).toMatch(/150\.00/u);
    });

    it.each([0, -1, 1.5, 32768])('rechaza la cantidad %s', async (cantidad) => {
      const res = await postCon(
        sesionDoctorA,
        '/presupuestos',
        conItem({
          tipoTratamientoId: tratamiento1,
          cantidad,
          precioUnitario: '150.00',
        }),
      );
      expect(res.status).toBe(400);
    });

    it('rechaza un tipoTratamientoId que no es UUID', async () => {
      const res = await postCon(
        sesionDoctorA,
        '/presupuestos',
        conItem({
          tipoTratamientoId: 'no-es-uuid',
          cantidad: 1,
          precioUnitario: '150.00',
        }),
      );
      expect(res.status).toBe(400);
    });

    it('valida DENTRO de cada linea, no solo el array', async () => {
      // Sin @ValidateNested + @Type, class-validator aceptaria cualquier cosa
      // dentro de `items` sin una queja.
      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId,
        items: [{ cualquierCosa: true }],
      });
      expect(res.status).toBe(400);
    });

    it('rechaza campos no declarados dentro de una linea', async () => {
      const res = await postCon(
        sesionDoctorA,
        '/presupuestos',
        conItem({
          tipoTratamientoId: tratamiento1,
          cantidad: 1,
          precioUnitario: '150.00',
          subtotal: '1.00',
        }),
      );
      expect(res.status).toBe(400);
    });

    it('rechaza mas lineas de las admitidas', async () => {
      const res = await postCon(sesionDoctorA, '/presupuestos', {
        pacienteId,
        items: Array.from({ length: 101 }, () => ({
          tipoTratamientoId: tratamiento1,
          cantidad: 1,
          precioUnitario: '1.00',
        })),
      });
      expect(res.status).toBe(400);
    });

    it('rechaza un estado que no existe en el enum', async () => {
      const id = await emitirDeA();
      const res = await patchCon(sesionDoctorA, `/presupuestos/${id}/estado`, {
        estado: 'PAGADO',
      });
      expect(res.status).toBe(400);
      expect(String(res.body.message)).toMatch(/ACEPTADO/u);
    });

    it('el listado acota el tamano de pagina', async () => {
      const res = await getCon(sesionDoctorA, '/presupuestos?tamanoPagina=1000000');
      expect(res.status).toBe(400);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 10 — CSRF
  // -------------------------------------------------------------------------
  describe('10. Proteccion CSRF', () => {
    it('emitir sin cabecera CSRF se rechaza con 403', async () => {
      const res = await request(app.getHttpServer())
        .post('/presupuestos')
        .set('Cookie', `${COOKIE_SESION}=${sesionDoctorA.cookieSesion}`)
        .send({
          pacienteId,
          items: [
            { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '150.00' },
          ],
        });

      expect(res.status).toBe(403);
    });

    it('cambiar de estado sin CSRF se rechaza con 403', async () => {
      const id = await emitirDeA();
      const res = await request(app.getHttpServer())
        .patch(`/presupuestos/${id}/estado`)
        .set('Cookie', `${COOKIE_SESION}=${sesionDoctorA.cookieSesion}`)
        .send({ estado: 'ENVIADO' });

      expect(res.status).toBe(403);
    });

    it('una cabecera CSRF que no coincide con la cookie se rechaza', async () => {
      const res = await request(app.getHttpServer())
        .post('/presupuestos')
        .set('Cookie', conSesion(sesionDoctorA))
        .set('x-csrf-token', 'token-que-no-coincide')
        .send({
          pacienteId,
          items: [
            { tipoTratamientoId: tratamiento1, cantidad: 1, precioUnitario: '150.00' },
          ],
        });

      expect(res.status).toBe(403);
    });
  });
});
