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
 * Pruebas E2E del ledger financiero.
 *
 * EL BLOQUE 5 ES LA RAZON DE SER DE LA SUITE. Verifica por SQL DIRECTO —no a
 * traves de la API— que los triggers de PostgreSQL rechazan UPDATE, DELETE y
 * TRUNCATE sobre `transacciones_financieras`. La distincion importa: comprobarlo
 * solo por la API demostraria que el backend no ofrece esos endpoints, que es
 * una afirmacion mucho mas debil. Lo que hace auditable al ledger es que la
 * sentencia se rechace VENGA DE DONDE VENGA, incluida una consola psql con las
 * credenciales de la aplicacion.
 *
 * Los otros bloques que justifican la suite:
 *
 *   BLOQUE 4 — la convencion de signos se aplica de verdad. Un CARGO negativo y
 *   un PAGO positivo se rechazan, porque el signo es lo que da sentido al saldo.
 *
 *   BLOQUE 6 — el AJUSTE no puede cruzar cuentas. Se intenta ajustar citando
 *   como origen el cargo de OTRO paciente: la clave foranea lo permitiria, y es
 *   la aplicacion la que tiene que impedirlo.
 *
 *   BLOQUE 8 — la aritmetica monetaria es EXACTA, con los importes que rompen
 *   los flotantes, y en ambos signos.
 *
 * Igual que las otras suites, se neutraliza el almacen del throttler; el rate
 * limiting queda fuera de cobertura como hueco conocido.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.tx.admin@duodent.test';
const EMAIL_RECEPCION = 'e2e.tx.recepcion@duodent.test';
const EMAIL_ODONTOLOGO = 'e2e.tx.odontologo@duodent.test';
const EMAIL_PACIENTE_A = 'e2e.tx.paciente.a@duodent.test';
const EMAIL_PACIENTE_B = 'e2e.tx.paciente.b@duodent.test';
const EMAILS = [
  EMAIL_ADMIN,
  EMAIL_RECEPCION,
  EMAIL_ODONTOLOGO,
  EMAIL_PACIENTE_A,
  EMAIL_PACIENTE_B,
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

describe('Transacciones financieras (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;

  const ids: Record<string, string> = {};
  let doctorId: string;
  let pacienteA: string;
  let pacienteB: string;
  let tratamientoId: string;
  let citaId: string;

  let sesionAdmin: Sesion;
  let sesionRecepcion: Sesion;
  let sesionOdontologo: Sesion;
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

    await verificarTriggersPresentes();
    await limpiar();

    const passwordHash = await argon2.hash(PASSWORD, PARAMETROS_ARGON2ID);
    const cuentas: Array<[string, RolUsuario]> = [
      [EMAIL_ADMIN, RolUsuario.SUPERADMIN],
      [EMAIL_RECEPCION, RolUsuario.RECEPCIONISTA],
      [EMAIL_ODONTOLOGO, RolUsuario.ODONTOLOGO],
      [EMAIL_PACIENTE_A, RolUsuario.PACIENTE],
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
        usuarioId: ids[EMAIL_ODONTOLOGO],
        especialidad: 'ODONTOLOGIA_GENERAL',
        numeroColegiatura: 'TX-1111',
      },
    });
    doctorId = doctor.id;

    const pa = await prisma.paciente.create({
      data: {
        usuarioId: ids[EMAIL_PACIENTE_A],
        responsableUsuarioId: ids[EMAIL_PACIENTE_A],
        nombreCompleto: 'Paciente Alfa Del Ledger',
        fechaNacimiento: new Date('1990-05-20T00:00:00.000Z'),
        telefonoContacto: null,
      },
    });
    pacienteA = pa.id;

    const pb = await prisma.paciente.create({
      data: {
        usuarioId: ids[EMAIL_PACIENTE_B],
        responsableUsuarioId: ids[EMAIL_PACIENTE_B],
        nombreCompleto: 'Paciente Beta Del Ledger',
        fechaNacimiento: new Date('1988-11-03T00:00:00.000Z'),
        telefonoContacto: null,
      },
    });
    pacienteB = pb.id;

    // Las sesiones se abren ANTES que el tratamiento: el catalogo ya no se
    // escribe con prisma.create, se da de alta por la API, y para eso hace falta
    // el token del odontologo dueño.
    sesionAdmin = await sesionDe(EMAIL_ADMIN);
    sesionRecepcion = await sesionDe(EMAIL_RECEPCION);
    sesionOdontologo = await sesionDe(EMAIL_ODONTOLOGO);
    sesionPaciente = await sesionDe(EMAIL_PACIENTE_A);

    // El tratamiento se crea POR LA API, no con prisma.create.
    //
    // Antes esta suite se lo fabricaba directamente en la base porque el modulo
    // de catalogo no existia. El atajo permitia sembrar un catalogo que la
    // aplicacion real nunca habria aceptado, y lo hacia justo en la suite del
    // ledger financiero — donde el importe es lo unico que se esta probando.
    // Ahora el precio cruza el value object `Dinero` al darse de alta.
    tratamientoId = await altaDeTratamiento(sesionOdontologo, {
      nombre: 'Profilaxis',
      precioBase: '200.00',
      duracionMinutos: 30,
    });

    // La cita SI sigue creandose con prisma.create, y la asimetria es
    // deliberada: agendar por la API exigiria que esta suite replicara el flujo
    // completo de Citas —franjas libres, roles que pueden agendar, formato de
    // fechas— que ya esta cubierto en su propia suite. Aqui la cita es solo el
    // ancla a la que cuelga un movimiento financiero. El catalogo era distinto:
    // no tenia suite propia ni forma de crearse por la API, y ese era el hueco.
    const cita = await prisma.cita.create({
      data: {
        pacienteId: pacienteA,
        doctorId,
        tipoTratamientoId: tratamientoId,
        fechaHoraInicio: new Date('2026-10-01T14:00:00.000Z'),
        fechaHoraFin: new Date('2026-10-01T14:30:00.000Z'),
        creadoPor: ids[EMAIL_RECEPCION],
      },
    });
    citaId = cita.id;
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
   * Precondicion explicita: si los triggers no estuvieran en `duodent_test`, el
   * bloque 5 pasaria a verde reportando que la inmutabilidad funciona cuando en
   * realidad no habria nada que la impusiera. Es el peor fallo posible de esta
   * suite —un falso verde sobre su afirmacion central— asi que se comprueba
   * antes de ejecutar nada.
   */
  async function verificarTriggersPresentes(): Promise<void> {
    const triggers = await prisma.$queryRaw<
      Array<{ tgname: string; es_statement: boolean }>
    >`
      SELECT tgname,
             (tgtype & 1) = 0 AS es_statement
        FROM pg_trigger
       WHERE tgrelid = 'transacciones_financieras'::regclass
         AND NOT tgisinternal
    `;

    const nombres = triggers.map((t) => t.tgname).sort();

    if (
      !nombres.includes('trg_bloquear_update_ledger') ||
      !nombres.includes('trg_bloquear_truncate_ledger')
    ) {
      throw new Error(
        'ABORTADO: faltan los triggers de inmutabilidad en ' +
          `transacciones_financieras (encontrados: ${nombres.join(', ') || 'ninguno'}). ` +
          'La suite no puede verificar la inmutabilidad si no esta impuesta.',
      );
    }

    const truncate = triggers.find(
      (t) => t.tgname === 'trg_bloquear_truncate_ledger',
    );

    // TRUNCATE no opera fila por fila: un trigger FOR EACH ROW no lo intercepta.
    // PostgreSQL ni siquiera deja crearlo asi, pero se comprueba porque es la
    // propiedad concreta que el hallazgo H-05 puso sobre la mesa.
    if (truncate?.es_statement !== true) {
      throw new Error(
        'ABORTADO: trg_bloquear_truncate_ledger no es FOR EACH STATEMENT.',
      );
    }
  }

  /**
   * La limpieza necesita DESACTIVAR LOS TRIGGERS, igual que en Fichas Clinicas y
   * por el mismo motivo: son ellos los que impiden borrar, y sin eso retirar los
   * datos de prueba es literalmente imposible.
   *
   * Desactivarlos exige ser DUENO de la tabla —privilegio que la aplicacion en
   * ejecucion no tiene, solo el rol que corrio la migracion—, asi que esta via
   * no esta abierta al backend. Que la limpieza tenga que escalar privilegios es,
   * de hecho, una confirmacion mas de que la restriccion muerde.
   *
   * Orden obligatorio por las FK, todas ON DELETE RESTRICT:
   * transacciones -> citas -> tipos_tratamiento -> doctores/pacientes ->
   * refresh_tokens -> usuarios.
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

      // Los ajustes referencian otras transacciones (ON DELETE RESTRICT), asi
      // que se borran primero los correctivos y despues los de origen.
      await prisma.transaccionFinanciera.deleteMany({
        where: {
          pacienteId: { in: idsPacientes },
          transaccionCorregidaId: { not: null },
        },
      });
      await prisma.transaccionFinanciera.deleteMany({
        where: { pacienteId: { in: idsPacientes } },
      });

      await prisma.cita.deleteMany({
        where: { pacienteId: { in: idsPacientes } },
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

  const getCon = (sesion: Sesion, ruta: string): request.Test =>
    request(app.getHttpServer()).get(ruta).set('Cookie', conSesion(sesion));

  /**
   * Da de alta un tratamiento en el catalogo del odontologo de la sesion.
   *
   * El `.expect(201)` detiene la suite aqui, con el error real del catalogo a la
   * vista, si el alta fallara.
   */
  async function altaDeTratamiento(
    sesion: Sesion,
    cuerpo: Record<string, unknown>,
  ): Promise<string> {
    const respuesta = await postCon(sesion, '/tipos-tratamiento', cuerpo).expect(
      201,
    );

    return respuesta.body.id as string;
  }

  /** Registra un CARGO y devuelve su id. Atajo de los bloques que lo necesitan. */
  async function cargoDe(
    paciente: string,
    monto: string,
  ): Promise<{ id: string }> {
    const res = await postCon(sesionRecepcion, '/transacciones', {
      pacienteId: paciente,
      tipoMovimiento: 'CARGO',
      monto,
    });

    expect(res.status).toBe(201);
    return { id: res.body.id as string };
  }

  // -------------------------------------------------------------------------
  // BLOQUE 1 — Autenticacion
  // -------------------------------------------------------------------------
  describe('1. Autenticacion', () => {
    it('sin token, el listado responde 401', async () => {
      await request(app.getHttpServer()).get('/transacciones').expect(401);
    });

    it('sin token, el registro responde 401', async () => {
      await request(app.getHttpServer())
        .post('/transacciones')
        .send({ pacienteId: pacienteA, tipoMovimiento: 'CARGO', monto: '10.00' })
        .expect(401);
    });

    it('con sesion pero sin cabecera CSRF, el registro responde 403', async () => {
      await request(app.getHttpServer())
        .post('/transacciones')
        .set('Cookie', conSesion(sesionRecepcion))
        .send({ pacienteId: pacienteA, tipoMovimiento: 'CARGO', monto: '10.00' })
        .expect(403);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 2 — Autorizacion por rol
  // -------------------------------------------------------------------------
  describe('2. Autorizacion por rol', () => {
    it('RECEPCIONISTA registra un cargo', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteA,
        tipoMovimiento: 'CARGO',
        monto: '200.00',
      });

      expect(res.status).toBe(201);
      expect(res.body.tipoMovimiento).toBe('CARGO');
    });

    it('SUPERADMIN registra un cargo', async () => {
      const res = await postCon(sesionAdmin, '/transacciones', {
        pacienteId: pacienteA,
        tipoMovimiento: 'CARGO',
        monto: '50.00',
      });

      expect(res.status).toBe(201);
    });

    /**
     * La diferencia con Presupuestos, y es deliberada.
     *
     * Un presupuesto es una oferta y su emisor necesita verla. El ledger es el
     * historial de pagos del paciente: no le hace falta a quien trata, y
     * sabiendolo puede condicionar la atencion.
     */
    it('ODONTOLOGO no puede registrar movimientos', async () => {
      const res = await postCon(sesionOdontologo, '/transacciones', {
        pacienteId: pacienteA,
        tipoMovimiento: 'CARGO',
        monto: '10.00',
      });

      expect(res.status).toBe(403);
    });

    it('ODONTOLOGO no puede listar el ledger', async () => {
      await getCon(sesionOdontologo, '/transacciones').expect(403);
    });

    it('PACIENTE no puede listar el ledger', async () => {
      await getCon(sesionPaciente, '/transacciones').expect(403);
    });

    it('PACIENTE no puede registrar movimientos', async () => {
      const res = await postCon(sesionPaciente, '/transacciones', {
        pacienteId: pacienteA,
        tipoMovimiento: 'PAGO',
        monto: '-10.00',
      });

      expect(res.status).toBe(403);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 3 — Registro de movimientos
  // -------------------------------------------------------------------------
  describe('3. Registro de movimientos', () => {
    it('un CARGO queda con su monto y su signo', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteA,
        citaId,
        tipoMovimiento: 'CARGO',
        monto: '200.00',
      });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        pacienteId: pacienteA,
        citaId,
        tipoMovimiento: 'CARGO',
        monto: '200.00',
        importe: '200.00',
        esCorrectivo: false,
        transaccionCorregidaId: null,
      });
    });

    it('un PAGO queda con monto negativo y su magnitud aparte', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteA,
        tipoMovimiento: 'PAGO',
        monto: '-120.50',
      });

      expect(res.status).toBe(201);
      expect(res.body.monto).toBe('-120.50');
      expect(res.body.importe).toBe('120.50');
    });

    it('un REEMBOLSO es positivo: deshace un pago', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteA,
        tipoMovimiento: 'REEMBOLSO',
        monto: '30.00',
      });

      expect(res.status).toBe(201);
      expect(res.body.monto).toBe('30.00');
    });

    it('la cita es opcional: hay movimientos que no nacen de una', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteA,
        tipoMovimiento: 'PAGO',
        monto: '-15.00',
      });

      expect(res.status).toBe(201);
      expect(res.body.citaId).toBeNull();
    });

    /**
     * `registradoPor` sale del TOKEN, no del cuerpo.
     *
     * Si viajara en el cuerpo, cualquiera con permiso de escritura podria
     * atribuir un asiento a un companero — y en un ledger inmutable esa
     * atribucion falsa se queda escrita para siempre.
     */
    it('el asiento se atribuye a quien lo teclea, no a quien diga el cuerpo', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteA,
        tipoMovimiento: 'CARGO',
        monto: '77.00',
      });

      expect(res.status).toBe(201);
      expect(res.body.registradoPor).toBe(ids[EMAIL_RECEPCION]);
    });

    it('un campo no declarado se rechaza en vez de ignorarse', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteA,
        tipoMovimiento: 'CARGO',
        monto: '10.00',
        registradoPor: ids[EMAIL_ADMIN],
      });

      expect(res.status).toBe(400);
    });

    it('un paciente inexistente responde 404 y no escribe nada', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: UUID_INEXISTENTE,
        tipoMovimiento: 'CARGO',
        monto: '10.00',
      });

      expect(res.status).toBe(404);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 4 — La convencion de signos
  // -------------------------------------------------------------------------
  describe('4. Convencion de signos', () => {
    it('un CARGO negativo se rechaza', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteA,
        tipoMovimiento: 'CARGO',
        monto: '-200.00',
      });

      expect(res.status).toBe(400);
    });

    it('un PAGO positivo se rechaza', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteA,
        tipoMovimiento: 'PAGO',
        monto: '200.00',
      });

      expect(res.status).toBe(400);
    });

    it('un REEMBOLSO negativo se rechaza', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteA,
        tipoMovimiento: 'REEMBOLSO',
        monto: '-10.00',
      });

      expect(res.status).toBe(400);
    });

    /** Lo impone `transacciones_financieras_monto_check`. */
    it.each(['0', '0.00', '-0.00'])(
      'un monto de %s se rechaza: un asiento de cero ocupa fila sin mover la cuenta',
      async (monto) => {
        const res = await postCon(sesionRecepcion, '/transacciones', {
          pacienteId: pacienteA,
          tipoMovimiento: 'CARGO',
          monto,
        });

        expect(res.status).toBe(400);
      },
    );

    /**
     * El rechazo llega del ValidationPipe, no del dominio, y por eso el mensaje
     * SI viaja intacto. Es la leccion del hallazgo H-07 en Fichas Clinicas: un
     * DomainError se convierte en "Solicitud invalida" y el cliente se queda sin
     * saber que corregir.
     */
    it('AJUSTE por el endpoint general se rechaza con un mensaje que explica la alternativa', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteA,
        tipoMovimiento: 'AJUSTE',
        monto: '10.00',
      });

      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toMatch(/ajustes/iu);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 5 — INMUTABILIDAD DEL LEDGER. El nucleo de la suite.
  // -------------------------------------------------------------------------
  describe('5. Inmutabilidad del ledger, verificada por SQL directo', () => {
    let idAsiento: string;

    beforeAll(async () => {
      const { id } = await cargoDe(pacienteA, '500.00');
      idAsiento = id;
    });

    /**
     * UPDATE denegado.
     *
     * Es el ataque que importa: alguien con credenciales de escritura cambiando
     * un importe ya cobrado. No hay endpoint que lo permita, pero eso solo
     * demuestra que ESTA aplicacion no lo ofrece. Lo que se comprueba aqui es que
     * el motor lo rechaza aunque la sentencia venga de una consola.
     */
    it('UPDATE sobre el monto se rechaza con SQLSTATE 23001', async () => {
      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE "transacciones_financieras" SET "monto" = 1.00 WHERE "id" = $1::uuid`,
          idAsiento,
        ),
      ).rejects.toThrow(/23001|inmutable/iu);
    });

    it('UPDATE sobre cualquier otra columna tambien se rechaza', async () => {
      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE "transacciones_financieras" SET "tipo_movimiento" = 'PAGO' WHERE "id" = $1::uuid`,
          idAsiento,
        ),
      ).rejects.toThrow(/23001|inmutable/iu);
    });

    it('DELETE se rechaza con SQLSTATE 23001', async () => {
      await expect(
        prisma.$executeRawUnsafe(
          `DELETE FROM "transacciones_financieras" WHERE "id" = $1::uuid`,
          idAsiento,
        ),
      ).rejects.toThrow(/23001|inmutable/iu);
    });

    /**
     * TRUNCATE denegado — el hallazgo H-05.
     *
     * Es el caso que el trigger FOR EACH ROW NO cubre: TRUNCATE no opera fila por
     * fila, asi que no existe OLD que pasarle. Hace falta un segundo trigger
     * declarado FOR EACH STATEMENT, y sin el la tabla entera se vacia de un solo
     * comando dejando los triggers de fila intactos y aparentemente funcionando.
     */
    it('TRUNCATE a secas se rechaza ya por la llave foranea (0A000)', async () => {
      // Desde que 20261005120100_agenda_reservas anadio
      // `autorizaciones_reembolso.transaccion_id`, el ledger esta referenciado
      // por otra tabla, y PostgreSQL rehusa truncar una tabla referida en una
      // llave foranea ANTES de disparar ningun trigger.
      //
      // Es una segunda barrera, independiente del trigger y anterior a el, pero
      // NO sustituye a la prueba de abajo: desaparece en cuanto alguien escriba
      // CASCADE, y por eso las dos pruebas tienen que coexistir. Una sola que
      // se contentara con "el TRUNCATE falla" dejaria de verificar el trigger
      // sin que nadie lo notara.
      await expect(
        prisma.$executeRawUnsafe('TRUNCATE TABLE "transacciones_financieras"'),
      ).rejects.toThrow(/0A000|llave foránea|foreign key/iu);
    });

    it('TRUNCATE CASCADE se rechaza: lo cubre el trigger FOR EACH STATEMENT', async () => {
      // CASCADE levanta la objecion de la llave foranea y deja que la
      // ejecucion llegue al trigger. Es la unica forma de seguir comprobando
      // el hallazgo H-05 ahora que la FK responde primero.
      //
      // El trigger es BEFORE, de modo que aborta el statement completo: ni el
      // ledger ni `autorizaciones_reembolso` pierden una sola fila, aunque
      // CASCADE las nombre a las dos.
      await expect(
        prisma.$executeRawUnsafe(
          'TRUNCATE TABLE "transacciones_financieras" CASCADE',
        ),
      ).rejects.toThrow(/23001|inmutable/iu);
    });

    /**
     * Y la comprobacion que cierra el bloque: despues de los cinco intentos, la
     * fila sigue exactamente como se escribio.
     *
     * Sin esto, los tests de arriba probarian que algo lanzo una excepcion, no
     * que el dato sobrevivio.
     */
    it('tras los cinco intentos, el asiento sigue intacto', async () => {
      const fila = await prisma.transaccionFinanciera.findUnique({
        where: { id: idAsiento },
      });

      expect(fila).not.toBeNull();
      expect(fila?.monto.toFixed(2)).toBe('500.00');
      expect(fila?.tipoMovimiento).toBe('CARGO');
    });

    it('la tabla conserva sus filas tras el intento de TRUNCATE', async () => {
      const total = await prisma.transaccionFinanciera.count({
        where: { pacienteId: pacienteA },
      });

      expect(total).toBeGreaterThan(0);
    });

    /**
     * La otra mitad de la afirmacion: por la API tampoco hay via.
     *
     * Es una comprobacion mas debil que las de SQL —dice que estos verbos no
     * estan enrutados, no que el dato sea inmutable— pero documenta la superficie
     * de la API, que es lo que un cliente puede intentar.
     */
    it('no existe PATCH sobre un asiento', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/transacciones/${idAsiento}`)
        .set('Cookie', conSesion(sesionAdmin))
        .set('x-csrf-token', sesionAdmin.csrf)
        .send({ monto: '1.00' });

      expect(res.status).toBe(404);
    });

    it('no existe DELETE sobre un asiento', async () => {
      const res = await request(app.getHttpServer())
        .delete(`/transacciones/${idAsiento}`)
        .set('Cookie', conSesion(sesionAdmin))
        .set('x-csrf-token', sesionAdmin.csrf);

      expect(res.status).toBe(404);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 6 — AJUSTE: la unica via de rectificacion
  // -------------------------------------------------------------------------
  describe('6. Ajustes', () => {
    it('SUPERADMIN registra un ajuste que corrige un cargo', async () => {
      const { id } = await cargoDe(pacienteA, '300.00');

      const res = await postCon(sesionAdmin, '/transacciones/ajustes', {
        transaccionCorregidaId: id,
        monto: '-100.00',
      });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        tipoMovimiento: 'AJUSTE',
        monto: '-100.00',
        transaccionCorregidaId: id,
        esCorrectivo: true,
      });
    });

    /** El unico tipo sin signo obligatorio; sin eso no podria rectificar. */
    it('un ajuste tambien puede ser positivo', async () => {
      const { id } = await cargoDe(pacienteA, '300.00');

      const res = await postCon(sesionAdmin, '/transacciones/ajustes', {
        transaccionCorregidaId: id,
        monto: '25.00',
      });

      expect(res.status).toBe(201);
      expect(res.body.monto).toBe('25.00');
    });

    /**
     * El paciente se HEREDA del asiento corregido, no se acepta del cliente.
     *
     * Es la defensa principal del modulo: si el cuerpo trajera `pacienteId`, se
     * podria descontar de la cuenta de uno citando el cargo de otro.
     */
    it('el ajuste hereda el paciente del asiento que corrige', async () => {
      const { id } = await cargoDe(pacienteB, '400.00');

      const res = await postCon(sesionAdmin, '/transacciones/ajustes', {
        transaccionCorregidaId: id,
        monto: '-50.00',
      });

      expect(res.status).toBe(201);
      expect(res.body.pacienteId).toBe(pacienteB);
    });

    /**
     * Y la consecuencia: no hay forma de EXPRESAR un ajuste cruzado.
     *
     * Enviar `pacienteId` no mueve el asiento a otra cuenta — lo rechaza el
     * whitelist del ValidationPipe, porque el DTO no declara ese campo.
     */
    it('enviar pacienteId en un ajuste se rechaza: el campo no existe', async () => {
      const { id } = await cargoDe(pacienteB, '400.00');

      const res = await postCon(sesionAdmin, '/transacciones/ajustes', {
        transaccionCorregidaId: id,
        pacienteId: pacienteA,
        monto: '-50.00',
      });

      expect(res.status).toBe(400);
    });

    it('un ajuste sobre una transaccion inexistente responde 404', async () => {
      const res = await postCon(sesionAdmin, '/transacciones/ajustes', {
        transaccionCorregidaId: UUID_INEXISTENTE,
        monto: '-10.00',
      });

      expect(res.status).toBe(404);
    });

    it('un ajuste de importe cero se rechaza', async () => {
      const { id } = await cargoDe(pacienteA, '100.00');

      const res = await postCon(sesionAdmin, '/transacciones/ajustes', {
        transaccionCorregidaId: id,
        monto: '0.00',
      });

      expect(res.status).toBe(400);
    });

    /**
     * El permiso mas estrecho del sistema.
     *
     * Un AJUSTE es la unica operacion que rectifica el ledger, y es exactamente
     * la que usaria quien quisiera tapar un descuadre propio. Que la emitiera el
     * mismo rol que cobra vaciaria de contenido la inmutabilidad.
     */
    it('RECEPCIONISTA no puede ajustar, aunque si pueda cobrar', async () => {
      const { id } = await cargoDe(pacienteA, '100.00');

      const res = await postCon(sesionRecepcion, '/transacciones/ajustes', {
        transaccionCorregidaId: id,
        monto: '-10.00',
      });

      expect(res.status).toBe(403);
    });

    it('ODONTOLOGO tampoco puede ajustar', async () => {
      const { id } = await cargoDe(pacienteA, '100.00');

      const res = await postCon(sesionOdontologo, '/transacciones/ajustes', {
        transaccionCorregidaId: id,
        monto: '-10.00',
      });

      expect(res.status).toBe(403);
    });

    /**
     * Corregir una correccion es legitimo en contabilidad: un ajuste puede
     * quedarse corto. La cadena completa es reconstruible por
     * `transaccion_corregida_id`, que es para lo que se anadio (H-06).
     */
    it('un ajuste puede corregir a otro ajuste', async () => {
      const { id } = await cargoDe(pacienteA, '600.00');

      const primero = await postCon(sesionAdmin, '/transacciones/ajustes', {
        transaccionCorregidaId: id,
        monto: '-100.00',
      });
      expect(primero.status).toBe(201);

      const segundo = await postCon(sesionAdmin, '/transacciones/ajustes', {
        transaccionCorregidaId: primero.body.id,
        monto: '-50.00',
      });

      expect(segundo.status).toBe(201);
      expect(segundo.body.transaccionCorregidaId).toBe(primero.body.id);
    });

    /**
     * El asiento corregido NO cambia. Es lo que distingue un ledger de un
     * UPDATE: quedan las dos filas, el error y su rectificacion.
     */
    it('el asiento corregido conserva su importe original', async () => {
      const { id } = await cargoDe(pacienteA, '800.00');

      await postCon(sesionAdmin, '/transacciones/ajustes', {
        transaccionCorregidaId: id,
        monto: '-800.00',
      });

      const original = await getCon(sesionAdmin, `/transacciones/${id}`);

      expect(original.status).toBe(200);
      expect(original.body.monto).toBe('800.00');
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 7 — Consulta y listado
  // -------------------------------------------------------------------------
  describe('7. Consulta y listado', () => {
    it('un asiento concreto se recupera por su id', async () => {
      const { id } = await cargoDe(pacienteA, '123.45');

      const res = await getCon(sesionRecepcion, `/transacciones/${id}`);

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(id);
      expect(res.body.monto).toBe('123.45');
    });

    it('un id inexistente responde 404', async () => {
      await getCon(sesionAdmin, `/transacciones/${UUID_INEXISTENTE}`).expect(
        404,
      );
    });

    it('un id mal formado responde 400', async () => {
      await getCon(sesionAdmin, '/transacciones/no-es-uuid').expect(400);
    });

    it('el listado filtra por paciente', async () => {
      const res = await getCon(
        sesionRecepcion,
        `/transacciones?pacienteId=${pacienteB}`,
      );

      expect(res.status).toBe(200);
      expect(res.body.items.length).toBeGreaterThan(0);
      for (const item of res.body.items) {
        expect(item.pacienteId).toBe(pacienteB);
      }
    });

    it('el listado filtra por tipo de movimiento', async () => {
      const res = await getCon(
        sesionRecepcion,
        `/transacciones?pacienteId=${pacienteA}&tipoMovimiento=PAGO`,
      );

      expect(res.status).toBe(200);
      for (const item of res.body.items) {
        expect(item.tipoMovimiento).toBe('PAGO');
      }
    });

    /**
     * Filtrar por AJUSTE SI es legitimo, aunque registrarlo por el endpoint
     * general no lo sea. El conjunto valido depende de la operacion.
     */
    it('el listado admite filtrar por AJUSTE', async () => {
      const res = await getCon(
        sesionRecepcion,
        '/transacciones?tipoMovimiento=AJUSTE',
      );

      expect(res.status).toBe(200);
      for (const item of res.body.items) {
        expect(item.tipoMovimiento).toBe('AJUSTE');
        expect(item.esCorrectivo).toBe(true);
      }
    });

    /** Un ledger se lee en el orden en que ocurrieron los hechos. */
    it('el listado llega en orden cronologico inverso', async () => {
      const res = await getCon(
        sesionRecepcion,
        `/transacciones?pacienteId=${pacienteA}&tamanoPagina=50`,
      );

      expect(res.status).toBe(200);

      const fechas = res.body.items.map((i: { registradoEn: string }) =>
        new Date(i.registradoEn).getTime(),
      );

      for (let i = 1; i < fechas.length; i += 1) {
        expect(fechas[i - 1]).toBeGreaterThanOrEqual(fechas[i]);
      }
    });

    it('la paginacion informa del total y de las paginas', async () => {
      const res = await getCon(
        sesionRecepcion,
        `/transacciones?pacienteId=${pacienteA}&tamanoPagina=2`,
      );

      expect(res.status).toBe(200);
      expect(res.body.items.length).toBeLessThanOrEqual(2);
      expect(res.body.tamanoPagina).toBe(2);
      expect(res.body.totalPaginas).toBe(Math.ceil(res.body.total / 2));
    });

    /** Sin techo, una sola peticion materializa la tabla entera (ASVS V13.2.2). */
    it('un tamanoPagina por encima del techo se rechaza', async () => {
      await getCon(sesionAdmin, '/transacciones?tamanoPagina=1000000').expect(
        400,
      );
    });

    it('un tipoMovimiento desconocido se rechaza', async () => {
      await getCon(sesionAdmin, '/transacciones?tipoMovimiento=REGALO').expect(
        400,
      );
    });

    it('no se puede pedir ordenacion: el orden de un ledger no es negociable', async () => {
      await getCon(sesionAdmin, '/transacciones?orden=monto').expect(400);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 8 — Aritmetica monetaria exacta
  // -------------------------------------------------------------------------
  describe('8. Aritmetica monetaria exacta', () => {
    /**
     * Los importes que rompen los flotantes.
     *
     * `0.1 + 0.2` da `0.30000000000000004` en IEEE 754. Trabajando en centavos
     * enteros el valor cruza intacto la API, el dominio y la columna.
     */
    it.each([
      ['0.01', '0.01'],
      ['0.10', '0.10'],
      ['0.20', '0.20'],
      ['1.05', '1.05'],
      ['99999999.99', '99999999.99'],
    ])('un cargo de %s vuelve como %s', async (enviado, esperado) => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteB,
        tipoMovimiento: 'CARGO',
        monto: enviado,
      });

      expect(res.status).toBe(201);
      expect(res.body.monto).toBe(esperado);
    });

    it.each([
      ['-0.01', '-0.01'],
      ['-1.05', '-1.05'],
      ['-99999999.99', '-99999999.99'],
    ])('un pago de %s vuelve como %s', async (enviado, esperado) => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteB,
        tipoMovimiento: 'PAGO',
        monto: enviado,
      });

      expect(res.status).toBe(201);
      expect(res.body.monto).toBe(esperado);
    });

    /** '7.5' son 750 centavos, no 705. El error que convierte 50 ctvos en 5. */
    it('un decimal de un digito se rellena a dos', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteB,
        tipoMovimiento: 'CARGO',
        monto: '7.5',
      });

      expect(res.status).toBe(201);
      expect(res.body.monto).toBe('7.50');
    });

    it('el importe llega a la columna con el mismo valor exacto', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteB,
        tipoMovimiento: 'CARGO',
        monto: '1234.56',
      });

      expect(res.status).toBe(201);

      const fila = await prisma.transaccionFinanciera.findUnique({
        where: { id: res.body.id as string },
      });

      expect(fila?.monto.toFixed(2)).toBe('1234.56');
    });

    it('el monto viaja como cadena, nunca como numero JSON', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteB,
        tipoMovimiento: 'CARGO',
        monto: '10.00',
      });

      expect(typeof res.body.monto).toBe('string');
      expect(typeof res.body.importe).toBe('string');
    });

    it('enviar el monto como numero se rechaza', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteB,
        tipoMovimiento: 'CARGO',
        monto: 10.0,
      });

      expect(res.status).toBe(400);
    });

    it('un monto por encima del techo de la columna se rechaza', async () => {
      const res = await postCon(sesionRecepcion, '/transacciones', {
        pacienteId: pacienteB,
        tipoMovimiento: 'CARGO',
        monto: '100000000.00',
      });

      expect(res.status).toBe(400);
    });

    it.each(['1.234', '1,50', 'abc', '--5', '1e3'])(
      'un monto mal formado (%s) se rechaza',
      async (monto) => {
        const res = await postCon(sesionRecepcion, '/transacciones', {
          pacienteId: pacienteB,
          tipoMovimiento: 'CARGO',
          monto,
        });

        expect(res.status).toBe(400);
      },
    );
  });

  // -------------------------------------------------------------------------
  // BLOQUE 9 — Residuo cero
  // -------------------------------------------------------------------------
  describe('9. Estado de la base tras la suite', () => {
    /**
     * Comprueba que los rechazos de los bloques anteriores NO escribieron.
     *
     * Un 400 que igualmente hubiera insertado la fila seria el peor resultado
     * posible en un ledger: el cliente cree que no paso nada y la fila esta
     * escrita para siempre.
     */
    it('ningun movimiento rechazado dejo fila', async () => {
      const invalidos = await prisma.transaccionFinanciera.count({
        where: {
          pacienteId: { in: [pacienteA, pacienteB] },
          OR: [
            { tipoMovimiento: 'CARGO', monto: { lt: 0 } },
            { tipoMovimiento: 'PAGO', monto: { gt: 0 } },
            { tipoMovimiento: 'REEMBOLSO', monto: { lt: 0 } },
            { monto: 0 },
          ],
        },
      });

      expect(invalidos).toBe(0);
    });

    it('todo AJUSTE escrito referencia un asiento de origen', async () => {
      const huerfanos = await prisma.transaccionFinanciera.count({
        where: {
          pacienteId: { in: [pacienteA, pacienteB] },
          tipoMovimiento: 'AJUSTE',
          transaccionCorregidaId: null,
        },
      });

      expect(huerfanos).toBe(0);
    });

    /**
     * Y la comprobacion que no puede faltar: cada AJUSTE pertenece al MISMO
     * paciente que el asiento que corrige.
     *
     * Ninguna restriccion del motor lo garantiza —la clave foranea solo exige
     * que el id exista—, asi que se verifica contra la base y no contra la API.
     */
    it('ningun ajuste cruza cuentas de pacientes distintos', async () => {
      const cruzados = await prisma.$queryRaw<Array<{ total: bigint }>>`
        SELECT COUNT(*)::bigint AS total
          FROM "transacciones_financieras" ajuste
          JOIN "transacciones_financieras" origen
            ON origen."id" = ajuste."transaccion_corregida_id"
         WHERE ajuste."paciente_id" <> origen."paciente_id"
      `;

      expect(Number(cruzados[0].total)).toBe(0);
    });
  });
});
