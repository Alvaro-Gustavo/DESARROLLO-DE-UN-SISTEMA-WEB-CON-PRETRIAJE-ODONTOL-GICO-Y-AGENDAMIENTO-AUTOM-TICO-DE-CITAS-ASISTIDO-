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
 * Pruebas E2E del modulo de Fichas Clinicas y Odontograma.
 *
 * Dos bloques son la prueba de fuego de este modulo, y ninguno de los dos se
 * puede verificar leyendo la respuesta HTTP:
 *
 *   BLOQUE 4 — el cifrado es REAL en reposo. Se lee la columna BYTEA con SQL
 *   directo y se comprueba que el diagnostico no aparece en claro. Sin esta
 *   prueba, un adaptador que guardara el texto tal cual pasaria igual todos los
 *   demas tests: la API devolveria exactamente lo que se envio.
 *
 *   BLOQUE 8 — el ledger clinico es inmutable. Se intenta un UPDATE y un DELETE
 *   por SQL directo y se comprueba que PostgreSQL los rechaza. Aqui la via HTTP
 *   no sirve para probarlo, porque la API no expone ninguna ruta de mutacion: lo
 *   que se verifica es que la garantia vive en el motor y no solo en la ausencia
 *   de endpoints.
 *
 * Igual que las otras suites, se neutraliza el almacen del throttler; el rate
 * limiting queda fuera de cobertura como hueco conocido.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.fc.admin@duodent.test';
const EMAIL_RECEPCION = 'e2e.fc.recepcion@duodent.test';
const EMAIL_ODONTOLOGO_A = 'e2e.fc.odontologo.a@duodent.test';
const EMAIL_ODONTOLOGO_B = 'e2e.fc.odontologo.b@duodent.test';
/** Rol ODONTOLOGO pero SIN fila en `doctores`: la distincion ROL / PERFIL. */
const EMAIL_ODONTOLOGO_SIN_PERFIL = 'e2e.fc.odontologo.sinperfil@duodent.test';
const EMAIL_PACIENTE = 'e2e.fc.paciente@duodent.test';
const EMAILS = [
  EMAIL_ADMIN,
  EMAIL_RECEPCION,
  EMAIL_ODONTOLOGO_A,
  EMAIL_ODONTOLOGO_B,
  EMAIL_ODONTOLOGO_SIN_PERFIL,
  EMAIL_PACIENTE,
];

const COOKIE_SESION = 'duodent_session';
const COOKIE_CSRF = 'csrf_token';

/**
 * Texto con una marca inconfundible. Si apareciera en los bytes de la columna,
 * el "cifrado" no estaria cifrando nada.
 */
const DIAGNOSTICO = 'Caries oclusal profunda en pieza 16 MARCA-CIFRADO-E2E';
const NOTAS = 'Paciente refiere sensibilidad al frio MARCA-NOTAS-E2E';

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

describe('Fichas Clinicas y Odontograma (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;

  const ids: Record<string, string> = {};
  let doctorA: string;
  let doctorB: string;
  let pacienteId: string;
  let pacienteSecundarioId: string;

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
      [EMAIL_ODONTOLOGO_SIN_PERFIL, RolUsuario.ODONTOLOGO],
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
        numeroColegiatura: 'FC-1111',
      },
    });
    doctorA = dA.id;

    const dB = await prisma.doctor.create({
      data: {
        usuarioId: ids[EMAIL_ODONTOLOGO_B],
        especialidad: 'PERIODONCIA',
        numeroColegiatura: 'FC-2222',
      },
    });
    doctorB = dB.id;

    // EMAIL_ODONTOLOGO_SIN_PERFIL NO recibe fila en `doctores`: es el caso que
    // distingue el ROL del PERFIL.

    const pac = await prisma.paciente.create({
      data: {
        usuarioId: ids[EMAIL_PACIENTE],
        responsableUsuarioId: ids[EMAIL_PACIENTE],
        nombreCompleto: 'Paciente De Fichas',
        fechaNacimiento: new Date('1988-03-14T00:00:00.000Z'),
        telefonoContacto: null,
      },
    });
    pacienteId = pac.id;

    // Segundo paciente sin cuenta de usuario asociada a esta suite: sirve para
    // comprobar que el odontograma de uno no se cuela en el del otro.
    const usuarioSecundario = await prisma.usuario.create({
      data: {
        email: 'e2e.fc.paciente2@duodent.test',
        passwordHash,
        rol: RolUsuario.PACIENTE,
      },
    });
    ids['e2e.fc.paciente2@duodent.test'] = usuarioSecundario.id;
    EMAILS.push('e2e.fc.paciente2@duodent.test');

    const pac2 = await prisma.paciente.create({
      data: {
        usuarioId: usuarioSecundario.id,
        responsableUsuarioId: usuarioSecundario.id,
        nombreCompleto: 'Paciente Secundario',
        fechaNacimiento: new Date('1995-07-01T00:00:00.000Z'),
        telefonoContacto: null,
      },
    });
    pacienteSecundarioId = pac2.id;

    sesionAdmin = await sesionDe(EMAIL_ADMIN);
    sesionRecepcion = await sesionDe(EMAIL_RECEPCION);
    sesionDoctorA = await sesionDe(EMAIL_ODONTOLOGO_A);
    sesionDoctorB = await sesionDe(EMAIL_ODONTOLOGO_B);
    sesionSinPerfil = await sesionDe(EMAIL_ODONTOLOGO_SIN_PERFIL);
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
   * Precondicion explicita: sin los triggers del ledger, media suite probaria
   * garantias que no existen y fallaria con mensajes desconcertantes. Mejor
   * abortar diciendo exactamente que falta.
   */
  async function verificarMigracionAplicada(): Promise<void> {
    const triggers = await prisma.$queryRaw<Array<{ tgname: string }>>`
      SELECT t.tgname
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
       WHERE NOT t.tgisinternal
         AND c.relname IN ('fichas_clinicas', 'odontograma_piezas')
    `;

    const esperados = [
      'trg_bloquear_mutacion_fichas',
      'trg_bloquear_mutacion_odontograma',
      'trg_bloquear_truncate_fichas',
      'trg_bloquear_truncate_odontograma',
    ];
    const presentes = triggers.map((t) => t.tgname);
    const faltan = esperados.filter((e) => !presentes.includes(e));

    if (faltan.length > 0) {
      throw new Error(
        `ABORTADO: faltan triggers del ledger clinico en duodent_test: ` +
          `${faltan.join(', ')}. Aplique la migracion 20260916120000_ledger_clinico ` +
          `con: npx prisma migrate deploy`,
      );
    }
  }

  /**
   * Orden obligatorio por las FK, todas ON DELETE RESTRICT:
   * odontograma_piezas -> fichas_clinicas -> citas -> tipos_tratamiento ->
   * doctores/pacientes -> refresh_tokens -> usuarios.
   *
   * LOS TRIGGERS SE DESACTIVAN PARA PODER LIMPIAR, y conviene que conste por que
   * no es una trampa: `trg_bloquear_mutacion_*` bloquea DELETE, asi que borrar
   * los datos de prueba es literalmente imposible sin desactivarlos. Hacerlo
   * exige ser DUENO de la tabla —un privilegio que la aplicacion no tiene, solo
   * el rol que corrio la migracion—, de modo que esta via no esta abierta al
   * backend en ejecucion. Que la limpieza necesite escalar privilegios es, de
   * hecho, una confirmacion mas de que la restriccion muerde.
   */
  async function limpiar(): Promise<void> {
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "odontograma_piezas" DISABLE TRIGGER USER',
    );
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "fichas_clinicas" DISABLE TRIGGER USER',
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

      const fichas = await prisma.fichaClinica.findMany({
        where: {
          OR: [
            { doctorId: { in: idsDoctores } },
            { pacienteId: { in: idsPacientes } },
          ],
        },
        select: { id: true },
      });
      const idsFichas = fichas.map((f) => f.id);

      await prisma.odontogramaPieza.deleteMany({
        where: { fichaClinicaId: { in: idsFichas } },
      });
      await prisma.fichaClinica.deleteMany({ where: { id: { in: idsFichas } } });
      await prisma.cita.deleteMany({
        where: {
          OR: [
            { doctorId: { in: idsDoctores } },
            { pacienteId: { in: idsPacientes } },
            { creadoPor: { in: idsUsuarios } },
          ],
        },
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
        'ALTER TABLE "fichas_clinicas" ENABLE TRIGGER USER',
      );
      await prisma.$executeRawUnsafe(
        'ALTER TABLE "odontograma_piezas" ENABLE TRIGGER USER',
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

  /** POST autenticado y con CSRF resuelto. */
  const postCon = (
    sesion: Sesion,
    ruta: string,
    cuerpo: Record<string, unknown>,
  ): request.Test =>
    request(app.getHttpServer())
      .post(ruta)
      .set(
        'Cookie',
        `${COOKIE_SESION}=${sesion.cookieSesion}; ${COOKIE_CSRF}=${sesion.csrf}`,
      )
      .set('x-csrf-token', sesion.csrf)
      .send(cuerpo);

  const getCon = (sesion: Sesion, ruta: string): request.Test =>
    request(app.getHttpServer())
      .get(ruta)
      .set('Cookie', `${COOKIE_SESION}=${sesion.cookieSesion}`);

  /** Crea una ficha del doctor A sobre el paciente principal. */
  async function crearFichaDeA(
    diagnostico: string = DIAGNOSTICO,
  ): Promise<string> {
    const res = await postCon(sesionDoctorA, '/fichas-clinicas', {
      pacienteId,
      diagnostico,
      notas: NOTAS,
    });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }

  // -------------------------------------------------------------------------
  // BLOQUE 1 — Autenticacion
  // -------------------------------------------------------------------------
  describe('1. Autenticacion', () => {
    it('sin token, el historial responde 401', async () => {
      await request(app.getHttpServer())
        .get(`/fichas-clinicas?pacienteId=${pacienteId}`)
        .expect(401);
    });

    it('sin token, el odontograma responde 401', async () => {
      await request(app.getHttpServer())
        .get(`/odontogramas/${pacienteId}`)
        .expect(401);
    });

    it('sin token, registrar una ficha responde 401', async () => {
      await request(app.getHttpServer())
        .post('/fichas-clinicas')
        .send({ pacienteId, diagnostico: 'x' })
        .expect(401);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 2 — Restricciones de rol
  // -------------------------------------------------------------------------
  describe('2. Restricciones de rol', () => {
    it('RECEPCIONISTA no puede leer el historial clinico', async () => {
      // Es la exclusion que define el modulo: recepcion agenda y cobra, no
      // accede al diagnostico. Minimo privilegio (ASVS V4.1.3).
      await getCon(
        sesionRecepcion,
        `/fichas-clinicas?pacienteId=${pacienteId}`,
      ).expect(403);
    });

    it('RECEPCIONISTA no puede ver el odontograma', async () => {
      await getCon(sesionRecepcion, `/odontogramas/${pacienteId}`).expect(403);
    });

    it('RECEPCIONISTA no puede registrar una ficha', async () => {
      const res = await postCon(sesionRecepcion, '/fichas-clinicas', {
        pacienteId,
        diagnostico: 'intento de recepcion',
      });
      expect(res.status).toBe(403);
    });

    it('PACIENTE no accede a su propio historial por esta API', async () => {
      // Decision explicita, no un olvido: el COMMENT auditado de la tabla
      // restringe el acceso al doctor asignado y al SuperAdmin. Queda anotado
      // como deuda frente al Habeas Data en application/visibilidad.ts.
      await getCon(
        sesionPaciente,
        `/fichas-clinicas?pacienteId=${pacienteId}`,
      ).expect(403);
    });

    it('SUPERADMIN NO puede registrar una ficha: audita, no firma', async () => {
      // Rompe la costumbre de los demas modulos a proposito. Una ficha firmada
      // por quien no ejecuto el acto seria un registro sin responsable clinico
      // real, en una tabla que no admite correccion.
      const res = await postCon(sesionAdmin, '/fichas-clinicas', {
        pacienteId,
        diagnostico: 'intento del administrador',
      });
      expect(res.status).toBe(403);
    });

    it('ODONTOLOGO con rol pero SIN perfil de doctor recibe 403 explicado', async () => {
      // Distincion ROL / PERFIL: `usuarios.rol` es lo que lee RolesGuard; la
      // fila de `doctores` es otra cosa. Aqui el 403 SI lleva mensaje, porque
      // el solicitante pregunta por su propia situacion y hay algo accionable.
      const res = await postCon(sesionSinPerfil, '/fichas-clinicas', {
        pacienteId,
        diagnostico: 'sin perfil',
      });
      expect(res.status).toBe(403);
      expect(String(res.body.message)).toMatch(/perfil de doctor/iu);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 3 — Registro de fichas
  // -------------------------------------------------------------------------
  describe('3. Registro de fichas', () => {
    it('un ODONTOLOGO registra una ficha y recibe 201', async () => {
      const res = await postCon(sesionDoctorA, '/fichas-clinicas', {
        pacienteId,
        diagnostico: DIAGNOSTICO,
        notas: NOTAS,
      });

      expect(res.status).toBe(201);
      expect(res.body.pacienteId).toBe(pacienteId);
      expect(res.body.diagnostico).toBe(DIAGNOSTICO);
      expect(res.body.notas).toBe(NOTAS);
      expect(res.body.citaId).toBeNull();
    });

    it('el doctor firmante sale del token, no del cuerpo', async () => {
      const res = await postCon(sesionDoctorA, '/fichas-clinicas', {
        pacienteId,
        diagnostico: 'firmada por A',
      });

      expect(res.status).toBe(201);
      expect(res.body.doctorId).toBe(doctorA);
      expect(res.body.doctorId).not.toBe(doctorB);
    });

    it('enviar doctorId en el cuerpo se rechaza de plano', async () => {
      // forbidNonWhitelisted. Sin esto se podria atribuir un diagnostico a un
      // colega que nunca vio al paciente, en una tabla sin correccion posible.
      const res = await postCon(sesionDoctorA, '/fichas-clinicas', {
        pacienteId,
        doctorId: doctorB,
        diagnostico: 'intento de suplantacion',
      });
      expect(res.status).toBe(400);
    });

    it('admite una ficha sin cita: la urgencia no agendada tambien se registra', async () => {
      const res = await postCon(sesionDoctorA, '/fichas-clinicas', {
        pacienteId,
        diagnostico: 'urgencia sin cita previa',
      });
      expect(res.status).toBe(201);
      expect(res.body.citaId).toBeNull();
    });

    it('varias fichas del mismo paciente conviven: una correccion es una entrada nueva', async () => {
      const primera = await crearFichaDeA('diagnostico inicial');
      const segunda = await crearFichaDeA('diagnostico corregido');

      expect(primera).not.toBe(segunda);

      const historial = await getCon(
        sesionDoctorA,
        `/fichas-clinicas?pacienteId=${pacienteId}`,
      );
      expect(historial.status).toBe(200);
      expect(historial.body.total).toBeGreaterThanOrEqual(2);
    });

    it('el historial llega en orden cronologico inverso', async () => {
      const res = await getCon(
        sesionDoctorA,
        `/fichas-clinicas?pacienteId=${pacienteId}&tamanoPagina=50`,
      );

      expect(res.status).toBe(200);
      const fechas = (res.body.items as Array<{ creadoEn: string }>).map((f) =>
        new Date(f.creadoEn).getTime(),
      );
      const ordenadas = [...fechas].sort((a, b) => b - a);
      expect(fechas).toEqual(ordenadas);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 4 — PRUEBA DE FUEGO: el cifrado es real en reposo
  // -------------------------------------------------------------------------
  describe('4. Cifrado AES-256-GCM verificado en la columna', () => {
    it('el diagnostico NO esta en claro en la base de datos', async () => {
      const fichaId = await crearFichaDeA();

      const filas = await prisma.$queryRaw<
        Array<{ diagnostico_cifrado: Uint8Array | null }>
      >`SELECT "diagnostico_cifrado" FROM "fichas_clinicas" WHERE "id" = ${fichaId}::uuid`;

      const bytes = Buffer.from(filas[0].diagnostico_cifrado as Uint8Array);

      // La comprobacion decisiva de toda la suite. Un adaptador que guardara el
      // texto tal cual pasaria todos los demas tests sin despeinarse, porque la
      // API devolveria exactamente lo que se le envio.
      expect(bytes.toString('utf8')).not.toContain('MARCA-CIFRADO-E2E');
      expect(bytes.toString('utf8')).not.toContain(DIAGNOSTICO);
      expect(bytes.toString('latin1')).not.toContain('MARCA-CIFRADO-E2E');
    });

    it('las notas tampoco estan en claro', async () => {
      const fichaId = await crearFichaDeA();

      const filas = await prisma.$queryRaw<
        Array<{ notas_cifradas: Uint8Array | null }>
      >`SELECT "notas_cifradas" FROM "fichas_clinicas" WHERE "id" = ${fichaId}::uuid`;

      const bytes = Buffer.from(filas[0].notas_cifradas as Uint8Array);
      expect(bytes.toString('utf8')).not.toContain('MARCA-NOTAS-E2E');
    });

    it('el sobre lleva IV de 12 bytes y etiqueta de 16 por delante', async () => {
      const textoBreve = 'ok';
      const res = await postCon(sesionDoctorA, '/fichas-clinicas', {
        pacienteId,
        diagnostico: textoBreve,
      });
      const fichaId = res.body.id as string;

      const filas = await prisma.$queryRaw<
        Array<{ diagnostico_cifrado: Uint8Array | null }>
      >`SELECT "diagnostico_cifrado" FROM "fichas_clinicas" WHERE "id" = ${fichaId}::uuid`;

      const bytes = Buffer.from(filas[0].diagnostico_cifrado as Uint8Array);

      // 12 (IV) + 16 (TAG) + 2 (texto, GCM es un cifrado de flujo y no rellena).
      expect(bytes.length).toBe(12 + 16 + textoBreve.length);
    });

    it('el mismo texto cifrado dos veces produce sobres DISTINTOS', async () => {
      // Es la consecuencia visible de usar un IV aleatorio por operacion.
      // Sobres identicos revelarian que dos pacientes comparten diagnostico sin
      // necesidad de descifrar nada; y en GCM, reutilizar un par (clave, IV) no
      // filtra un mensaje, filtra la clave de autenticacion.
      const a = await crearFichaDeA('texto identico para comparar');
      const b = await crearFichaDeA('texto identico para comparar');

      const filas = await prisma.$queryRaw<
        Array<{ id: string; diagnostico_cifrado: Uint8Array | null }>
      >`SELECT "id", "diagnostico_cifrado" FROM "fichas_clinicas" WHERE "id" IN (${a}::uuid, ${b}::uuid)`;

      expect(filas).toHaveLength(2);
      const [uno, dos] = filas.map((f) =>
        Buffer.from(f.diagnostico_cifrado as Uint8Array).toString('hex'),
      );
      expect(uno).not.toBe(dos);
    });

    it('el ciclo completo devuelve el texto original', async () => {
      const fichaId = await crearFichaDeA();
      const res = await getCon(sesionDoctorA, `/fichas-clinicas/${fichaId}`);

      expect(res.status).toBe(200);
      expect(res.body.diagnostico).toBe(DIAGNOSTICO);
      expect(res.body.notas).toBe(NOTAS);
    });

    it('el propio ledger impide manipular el sobre por la via normal', async () => {
      const fichaId = await crearFichaDeA();

      // Primer hallazgo, y no estaba planeado: este test se escribio para probar
      // GCM y acabo probando otra cosa. Corromper un byte exige un UPDATE, y el
      // trigger del ledger lo rechaza. Un atacante con permisos de escritura
      // sobre la tabla NO puede alterar un diagnostico: necesitaria ser DUENO de
      // la tabla para desactivar el trigger antes.
      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE "fichas_clinicas"
              SET "diagnostico_cifrado" = set_byte("diagnostico_cifrado", 30, 0)
            WHERE "id" = $1::uuid`,
          fichaId,
        ),
      ).rejects.toThrow(/23001/u);
    });

    it('un sobre corrupto hace fallar la lectura en vez de devolver basura', async () => {
      const fichaId = await crearFichaDeA();

      // Aqui SI se desactiva el trigger, escalando a dueno de la tabla. No es
      // hacer trampa: simula el escenario que el trigger no cubre —corrupcion de
      // disco, una restauracion parcial de backup, un cambio de clave maestra—,
      // donde los bytes dejan de ser los que se cifraron sin que nadie haya
      // ejecutado un UPDATE.
      //
      // Con un modo sin autenticar (CBC) esto devolveria texto corrupto en
      // silencio, o texto plausible si el ataque esta bien construido. Con GCM
      // la etiqueta no cuadra y el descifrado falla.
      await prisma.$executeRawUnsafe(
        'ALTER TABLE "fichas_clinicas" DISABLE TRIGGER USER',
      );
      try {
        await prisma.$executeRawUnsafe(
          `UPDATE "fichas_clinicas"
              SET "diagnostico_cifrado" = set_byte("diagnostico_cifrado", 30, 0)
            WHERE "id" = $1::uuid`,
          fichaId,
        );

        const res = await getCon(sesionDoctorA, `/fichas-clinicas/${fichaId}`);

        // 500 a proposito: no es culpa del cliente, es un incidente de
        // integridad. Un 400 lo presentaria como un error de peticion y lo
        // enterraria entre las validaciones rutinarias.
        expect(res.status).toBe(500);
        // El detalle no sale al cliente (ASVS V7.4.1).
        expect(String(res.body.message)).not.toMatch(/AES|GCM|integridad/iu);

        // Se retira la fila corrupta en el acto: dejarla viva convertiria
        // cualquier lectura posterior del historial de este paciente en un 500
        // desconcertante, y este test es el unico que sabe por que existe.
        await prisma.$executeRawUnsafe(
          `DELETE FROM "fichas_clinicas" WHERE "id" = $1::uuid`,
          fichaId,
        );
      } finally {
        await prisma.$executeRawUnsafe(
          'ALTER TABLE "fichas_clinicas" ENABLE TRIGGER USER',
        );
      }
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 5 — Aislamiento IDOR
  // -------------------------------------------------------------------------
  describe('5. Aislamiento por IDOR', () => {
    let fichaDeA: string;

    beforeAll(async () => {
      fichaDeA = await crearFichaDeA('diagnostico privado del doctor A');
    });

    it('el doctor B recibe 404 —no 403— sobre la ficha del doctor A', async () => {
      // Un 403 confirmaria que ese identificador corresponde a una ficha real,
      // y con ello que ese paciente fue atendido (ASVS V4.1.1).
      const res = await getCon(sesionDoctorB, `/fichas-clinicas/${fichaDeA}`);
      expect(res.status).toBe(404);
    });

    it('el 404 por ficha ajena es indistinguible del 404 por ficha inexistente', async () => {
      const inexistente = '11111111-1111-4111-8111-111111111111';

      const ajena = await getCon(sesionDoctorB, `/fichas-clinicas/${fichaDeA}`);
      const nula = await getCon(sesionDoctorB, `/fichas-clinicas/${inexistente}`);

      expect(ajena.status).toBe(nula.status);
      expect(ajena.body.message).toBe(nula.body.message);
    });

    it('el historial del doctor B no incluye las fichas del doctor A', async () => {
      const res = await getCon(
        sesionDoctorB,
        `/fichas-clinicas?pacienteId=${pacienteId}&tamanoPagina=100`,
      );

      expect(res.status).toBe(200);
      const doctores = (res.body.items as Array<{ doctorId: string }>).map(
        (f) => f.doctorId,
      );
      expect(doctores).not.toContain(doctorA);
    });

    it('el SUPERADMIN si lee cualquier ficha: modo auditoria', async () => {
      const res = await getCon(sesionAdmin, `/fichas-clinicas/${fichaDeA}`);
      expect(res.status).toBe(200);
      expect(res.body.diagnostico).toBe('diagnostico privado del doctor A');
    });

    it('el doctor B no puede anotar en la ficha del doctor A', async () => {
      const res = await postCon(
        sesionDoctorB,
        `/fichas-clinicas/${fichaDeA}/piezas`,
        { numeroPieza: 21, estado: 'CARIES' },
      );
      expect(res.status).toBe(404);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 6 — Notacion FDI y anotaciones del odontograma
  // -------------------------------------------------------------------------
  describe('6. Odontograma: notacion FDI', () => {
    let ficha: string;

    beforeAll(async () => {
      ficha = await crearFichaDeA('ficha para el odontograma');
    });

    it('acepta una pieza valida y responde 201', async () => {
      const res = await postCon(sesionDoctorA, `/fichas-clinicas/${ficha}/piezas`, {
        numeroPieza: 16,
        estado: 'CARIES',
        observacion: 'cara oclusal',
      });

      expect(res.status).toBe(201);
      expect(res.body.numeroPieza).toBe(16);
      expect(res.body.estado).toBe('CARIES');
    });

    it.each([19, 20, 29, 30, 39, 40])(
      'rechaza la pieza %i con 400: esta en 11..48 pero no es una pieza dental',
      async (numeroPieza) => {
        // Regresion del hallazgo H-07 por la via de la API.
        const res = await postCon(
          sesionDoctorA,
          `/fichas-clinicas/${ficha}/piezas`,
          { numeroPieza, estado: 'SANA' },
        );
        expect(res.status).toBe(400);
      },
    );

    it('el mensaje de error nombra los cuadrantes validos', async () => {
      const res = await postCon(sesionDoctorA, `/fichas-clinicas/${ficha}/piezas`, {
        numeroPieza: 19,
        estado: 'SANA',
      });
      expect(String(res.body.message)).toMatch(/11-18/u);
    });

    it('rechaza denticion temporal (51-85), que el CHECK tampoco admite', async () => {
      const res = await postCon(sesionDoctorA, `/fichas-clinicas/${ficha}/piezas`, {
        numeroPieza: 51,
        estado: 'SANA',
      });
      expect(res.status).toBe(400);
    });

    it('rechaza un estado que no existe en el enum', async () => {
      const res = await postCon(sesionDoctorA, `/fichas-clinicas/${ficha}/piezas`, {
        numeroPieza: 11,
        estado: 'PICADA',
      });
      expect(res.status).toBe(400);
      expect(String(res.body.message)).toMatch(/CARIES/u);
    });

    it('la misma pieza se puede anotar dos veces en la misma ficha', async () => {
      // No hay UNIQUE (ficha, pieza) y es deliberado: al no existir UPDATE,
      // repetir una pieza es la forma normal de registrar su evolucion.
      const primera = await postCon(
        sesionDoctorA,
        `/fichas-clinicas/${ficha}/piezas`,
        { numeroPieza: 24, estado: 'CARIES' },
      );
      const segunda = await postCon(
        sesionDoctorA,
        `/fichas-clinicas/${ficha}/piezas`,
        { numeroPieza: 24, estado: 'OBTURADA' },
      );

      expect(primera.status).toBe(201);
      expect(segunda.status).toBe(201);
      expect(primera.body.id).not.toBe(segunda.body.id);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 7 — Odontograma vigente consolidado
  // -------------------------------------------------------------------------
  describe('7. Odontograma vigente', () => {
    it('la ultima anotacion de una pieza es la que vale', async () => {
      const ficha = await crearFichaDeA('evolucion de la pieza 33');

      await postCon(sesionDoctorA, `/fichas-clinicas/${ficha}/piezas`, {
        numeroPieza: 33,
        estado: 'CARIES',
      });
      await postCon(sesionDoctorA, `/fichas-clinicas/${ficha}/piezas`, {
        numeroPieza: 33,
        estado: 'OBTURADA',
      });

      const res = await getCon(sesionDoctorA, `/odontogramas/${pacienteId}`);
      expect(res.status).toBe(200);

      const pieza33 = (
        res.body.piezas as Array<{ numeroPieza: number; estado: string }>
      ).find((p) => p.numeroPieza === 33);

      expect(pieza33?.estado).toBe('OBTURADA');
    });

    it('cada pieza aparece UNA sola vez, por muchas anotaciones que tenga', async () => {
      const res = await getCon(sesionDoctorA, `/odontogramas/${pacienteId}`);
      const numeros = (res.body.piezas as Array<{ numeroPieza: number }>).map(
        (p) => p.numeroPieza,
      );

      expect(new Set(numeros).size).toBe(numeros.length);
    });

    it('consolida anotaciones de doctores DISTINTOS', async () => {
      // Es la unica lectura del modulo que cruza fichas de varios doctores.
      // Restringirla por autor produciria odontogramas con huecos falsos: una
      // pieza extraida por un colega apareceria como si nunca se hubiera tocado.
      const fichaB = await postCon(sesionDoctorB, '/fichas-clinicas', {
        pacienteId,
        diagnostico: 'atencion del doctor B',
      });
      expect(fichaB.status).toBe(201);

      await postCon(
        sesionDoctorB,
        `/fichas-clinicas/${fichaB.body.id}/piezas`,
        { numeroPieza: 47, estado: 'AUSENTE' },
      );

      const res = await getCon(sesionDoctorA, `/odontogramas/${pacienteId}`);
      const pieza47 = (
        res.body.piezas as Array<{ numeroPieza: number; estado: string }>
      ).find((p) => p.numeroPieza === 47);

      expect(pieza47?.estado).toBe('AUSENTE');
    });

    it('la observacion ajena se oculta, el resto de la pieza no', async () => {
      const fichaB = await postCon(sesionDoctorB, '/fichas-clinicas', {
        pacienteId,
        diagnostico: 'observacion privada de B',
      });
      await postCon(
        sesionDoctorB,
        `/fichas-clinicas/${fichaB.body.id}/piezas`,
        {
          numeroPieza: 45,
          estado: 'ENDODONCIA',
          observacion: 'nota clinica privada de B',
        },
      );

      // El doctor A ve el estado estructural pero no el texto libre: es el
      // unico campo del odontograma que viaja sin cifrar.
      const paraA = await getCon(sesionDoctorA, `/odontogramas/${pacienteId}`);
      const vistaA = (
        paraA.body.piezas as Array<{
          numeroPieza: number;
          estado: string;
          observacion: string | null;
        }>
      ).find((p) => p.numeroPieza === 45);

      expect(vistaA?.estado).toBe('ENDODONCIA');
      expect(vistaA?.observacion).toBeNull();

      // Su autor si la ve.
      const paraB = await getCon(sesionDoctorB, `/odontogramas/${pacienteId}`);
      const vistaB = (
        paraB.body.piezas as Array<{
          numeroPieza: number;
          observacion: string | null;
        }>
      ).find((p) => p.numeroPieza === 45);

      expect(vistaB?.observacion).toBe('nota clinica privada de B');
    });

    it('el odontograma de un paciente no se mezcla con el de otro', async () => {
      const res = await getCon(
        sesionDoctorA,
        `/odontogramas/${pacienteSecundarioId}`,
      );

      expect(res.status).toBe(200);
      expect(res.body.piezas).toHaveLength(0);
      expect(res.body.piezasRegistradas).toBe(0);
    });

    it('el resumen cuenta ausentes y piezas que requieren tratamiento', async () => {
      const res = await getCon(sesionDoctorA, `/odontogramas/${pacienteId}`);

      const piezas = res.body.piezas as Array<{
        ausente: boolean;
        requiereTratamiento: boolean;
      }>;

      expect(res.body.piezasAusentes).toBe(
        piezas.filter((p) => p.ausente).length,
      );
      expect(res.body.piezasQueRequierenTratamiento).toBe(
        piezas.filter((p) => p.requiereTratamiento).length,
      );
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 8 — PRUEBA DE FUEGO: el ledger clinico es inmutable
  // -------------------------------------------------------------------------
  describe('8. Inmutabilidad del ledger clinico', () => {
    it('la API no expone ninguna ruta de mutacion sobre una ficha', async () => {
      const ficha = await crearFichaDeA('intento de mutacion');

      const patch = await request(app.getHttpServer())
        .patch(`/fichas-clinicas/${ficha}`)
        .set(
          'Cookie',
          `${COOKIE_SESION}=${sesionDoctorA.cookieSesion}; ${COOKIE_CSRF}=${sesionDoctorA.csrf}`,
        )
        .set('x-csrf-token', sesionDoctorA.csrf)
        .send({ diagnostico: 'reescrito' });

      const del = await request(app.getHttpServer())
        .delete(`/fichas-clinicas/${ficha}`)
        .set(
          'Cookie',
          `${COOKIE_SESION}=${sesionDoctorA.cookieSesion}; ${COOKIE_CSRF}=${sesionDoctorA.csrf}`,
        )
        .set('x-csrf-token', sesionDoctorA.csrf);

      expect(patch.status).toBe(404);
      expect(del.status).toBe(404);
    });

    it('PostgreSQL rechaza un UPDATE sobre fichas_clinicas', async () => {
      // La ausencia de endpoints es politica de la aplicacion y se puede
      // revertir con un commit. Esto comprueba que la garantia vive en el motor.
      const ficha = await crearFichaDeA('proteccion del motor');

      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE "fichas_clinicas" SET "paciente_id" = "paciente_id" WHERE "id" = $1::uuid`,
          ficha,
        ),
      ).rejects.toThrow(/23001|inmutable/iu);
    });

    it('PostgreSQL rechaza un DELETE sobre fichas_clinicas', async () => {
      const ficha = await crearFichaDeA('proteccion del motor ante borrado');

      await expect(
        prisma.$executeRawUnsafe(
          `DELETE FROM "fichas_clinicas" WHERE "id" = $1::uuid`,
          ficha,
        ),
      ).rejects.toThrow(/23001|inmutable/iu);
    });

    it('PostgreSQL rechaza un UPDATE sobre odontograma_piezas', async () => {
      const ficha = await crearFichaDeA('proteccion de las piezas');
      const pieza = await postCon(
        sesionDoctorA,
        `/fichas-clinicas/${ficha}/piezas`,
        { numeroPieza: 18, estado: 'SANA' },
      );

      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE "odontograma_piezas" SET "estado_pieza" = 'AUSENTE' WHERE "id" = $1::uuid`,
          pieza.body.id as string,
        ),
      ).rejects.toThrow(/23001|inmutable/iu);
    });

    it('PostgreSQL rechaza TRUNCATE, que un trigger FOR EACH ROW no intercepta', async () => {
      // TRUNCATE no opera fila por fila: sin un trigger FOR EACH STATEMENT, la
      // inmutabilidad de arriba se evadiria con una sola sentencia. Es el mismo
      // hallazgo auditado en el ledger financiero.
      await expect(
        prisma.$executeRawUnsafe(`TRUNCATE "odontograma_piezas" CASCADE`),
      ).rejects.toThrow(/23001|inmutable/iu);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 9 — Validaciones de esquema
  // -------------------------------------------------------------------------
  describe('9. Validaciones de esquema', () => {
    it('rechaza una ficha sin diagnostico ni notas', async () => {
      // Regla de negocio, no de formato: una ficha vacia no es un acto clinico
      // registrado, y al ser append-only el error no tendria arreglo.
      const res = await postCon(sesionDoctorA, '/fichas-clinicas', {
        pacienteId,
      });
      expect(res.status).toBe(400);
    });

    it('rechaza una ficha cuyos textos son solo espacios', async () => {
      const res = await postCon(sesionDoctorA, '/fichas-clinicas', {
        pacienteId,
        diagnostico: '   ',
        notas: '\n\t ',
      });
      expect(res.status).toBe(400);
    });

    it('rechaza un pacienteId que no es UUID', async () => {
      const res = await postCon(sesionDoctorA, '/fichas-clinicas', {
        pacienteId: 'no-es-uuid',
        diagnostico: 'x',
      });
      expect(res.status).toBe(400);
    });

    it('rechaza un diagnostico que supera el limite de longitud', async () => {
      const res = await postCon(sesionDoctorA, '/fichas-clinicas', {
        pacienteId,
        diagnostico: 'a'.repeat(5001),
      });
      expect(res.status).toBe(400);
    });

    it('rechaza campos no declarados en el DTO', async () => {
      const res = await postCon(sesionDoctorA, '/fichas-clinicas', {
        pacienteId,
        diagnostico: 'x',
        creadoEn: '2020-01-01T00:00:00.000Z',
      });
      expect(res.status).toBe(400);
    });

    it('rechaza un pacienteId que no existe con 404, sin decir cual falto', async () => {
      const res = await postCon(sesionDoctorA, '/fichas-clinicas', {
        pacienteId: '22222222-2222-4222-8222-222222222222',
        diagnostico: 'paciente inexistente',
      });
      expect(res.status).toBe(404);
    });

    it('el historial exige pacienteId', async () => {
      const res = await getCon(sesionDoctorA, '/fichas-clinicas');
      expect(res.status).toBe(400);
    });

    it('el historial acota el tamano de pagina', async () => {
      const res = await getCon(
        sesionDoctorA,
        `/fichas-clinicas?pacienteId=${pacienteId}&tamanoPagina=1000000`,
      );
      expect(res.status).toBe(400);
    });

    it('ningun mensaje de error filtra nombres de tabla, columna o constraint', async () => {
      const res = await postCon(sesionDoctorA, '/fichas-clinicas', {
        pacienteId: '33333333-3333-4333-8333-333333333333',
        diagnostico: 'x',
      });

      const cuerpo = JSON.stringify(res.body);
      expect(cuerpo).not.toMatch(/fichas_clinicas|chk_|trg_|prisma|fkey/iu);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 10 — CSRF
  // -------------------------------------------------------------------------
  describe('10. Proteccion CSRF', () => {
    it('un POST sin cabecera CSRF se rechaza con 403', async () => {
      const res = await request(app.getHttpServer())
        .post('/fichas-clinicas')
        .set('Cookie', `${COOKIE_SESION}=${sesionDoctorA.cookieSesion}`)
        .send({ pacienteId, diagnostico: 'sin csrf' });

      expect(res.status).toBe(403);
    });

    it('un POST con cabecera CSRF que no coincide con la cookie se rechaza', async () => {
      const res = await request(app.getHttpServer())
        .post('/fichas-clinicas')
        .set(
          'Cookie',
          `${COOKIE_SESION}=${sesionDoctorA.cookieSesion}; ${COOKIE_CSRF}=${sesionDoctorA.csrf}`,
        )
        .set('x-csrf-token', 'token-que-no-coincide')
        .send({ pacienteId, diagnostico: 'csrf incorrecto' });

      expect(res.status).toBe(403);
    });

    it('anotar una pieza tambien exige CSRF', async () => {
      const ficha = await crearFichaDeA('csrf en subrecurso');

      const res = await request(app.getHttpServer())
        .post(`/fichas-clinicas/${ficha}/piezas`)
        .set('Cookie', `${COOKIE_SESION}=${sesionDoctorA.cookieSesion}`)
        .send({ numeroPieza: 11, estado: 'SANA' });

      expect(res.status).toBe(403);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 11 — El odontograma de cada consulta, en el historial
  // -------------------------------------------------------------------------
  /*
    Cada ficha del historial lleva la radiografia de SU consulta: las piezas que
    se anotaron en ella, con su ultimo estado dentro de la ficha. Lo que se
    certifica es que dos consultas del mismo paciente NO se contaminan: lo
    anotado en la segunda no aparece en la primera, aunque el odontograma
    vigente —el consolidado— si las junte.
  */
  describe('11. Historial: odontograma instanciado por consulta', () => {
    type FichaConOdontograma = {
      id: string;
      odontograma: {
        piezasRegistradas: number;
        anotaciones: number;
        piezas: Array<{
          numeroPieza: number;
          estado: string;
          fichaClinicaId: string;
        }>;
      };
    };

    let primera: string;
    let segunda: string;

    beforeAll(async () => {
      primera = await crearFichaDeA('consulta 1 del historial por sesion');
      await postCon(sesionDoctorA, `/fichas-clinicas/${primera}/piezas`, {
        numeroPieza: 26,
        estado: 'CARIES',
      }).expect(201);

      segunda = await crearFichaDeA('consulta 2 del historial por sesion');
      await postCon(sesionDoctorA, `/fichas-clinicas/${segunda}/piezas`, {
        numeroPieza: 26,
        estado: 'OBTURADA',
      }).expect(201);
      await postCon(sesionDoctorA, `/fichas-clinicas/${segunda}/piezas`, {
        numeroPieza: 36,
        estado: 'ENDODONCIA',
      }).expect(201);
    });

    async function historial(): Promise<FichaConOdontograma[]> {
      const res = await getCon(
        sesionDoctorA,
        `/fichas-clinicas?pacienteId=${pacienteId}&tamanoPagina=100`,
      ).expect(200);
      return res.body.items as FichaConOdontograma[];
    }

    it('cada ficha trae SOLO las piezas que se anotaron en ella', async () => {
      const fichas = await historial();
      const uno = fichas.find((f) => f.id === primera);
      const dos = fichas.find((f) => f.id === segunda);

      expect(uno?.odontograma.piezas).toEqual([
        expect.objectContaining({ numeroPieza: 26, estado: 'CARIES' }),
      ]);
      expect(dos?.odontograma.piezas.map((p) => p.numeroPieza)).toEqual([
        26, 36,
      ]);
      // La pieza 36 se anoto en la segunda consulta: no existe en la primera.
      expect(uno?.odontograma.piezas.some((p) => p.numeroPieza === 36)).toBe(
        false,
      );
    });

    it('la primera consulta conserva la caries: no la reescribe la segunda', async () => {
      const uno = (await historial()).find((f) => f.id === primera);
      expect(uno?.odontograma.piezas[0].estado).toBe('CARIES');

      // El consolidado, en cambio, si responde «como esta hoy».
      const vigente = await getCon(
        sesionDoctorA,
        `/odontogramas/${pacienteId}`,
      ).expect(200);
      const hoy = (
        vigente.body.piezas as Array<{ numeroPieza: number; estado: string }>
      ).find((p) => p.numeroPieza === 26);
      expect(hoy?.estado).toBe('OBTURADA');
    });

    it('toda pieza del odontograma de una ficha apunta a esa ficha', async () => {
      for (const ficha of await historial()) {
        expect(
          ficha.odontograma.piezas.every((p) => p.fichaClinicaId === ficha.id),
        ).toBe(true);
        expect(ficha.odontograma.piezasRegistradas).toBe(
          ficha.odontograma.piezas.length,
        );
      }
    });

    it('una consulta sin anotaciones trae un odontograma vacio, no ausente', async () => {
      const sinPiezas = await crearFichaDeA('consulta sin hallazgos por pieza');
      const ficha = (await historial()).find((f) => f.id === sinPiezas);

      expect(ficha?.odontograma).toEqual(
        expect.objectContaining({ piezasRegistradas: 0, anotaciones: 0 }),
      );
    });

    it('la confirmacion de la documentacion asistida escribe la radiografia de SU consulta', async () => {
      const res = await postCon(
        sesionDoctorA,
        '/documentacion-clinica/confirmar',
        {
          pacienteId,
          diagnostico: 'confirmada por dictado',
          hallazgos: [
            { numeroPieza: 14, estado: 'CORONA' },
            { numeroPieza: 15, estado: 'SANA' },
          ],
        },
      ).expect(201);

      const confirmada = (await historial()).find(
        (f) => f.id === res.body.ficha.id,
      );
      expect(
        confirmada?.odontograma.piezas.map((p) => [p.numeroPieza, p.estado]),
      ).toEqual([
        [14, 'CORONA'],
        [15, 'SANA'],
      ]);
    });
  });

  // -------------------------------------------------------------------------
  // BLOQUE 12 — Cerrojo legal de 24 horas sobre las anotaciones
  // -------------------------------------------------------------------------
  /*
    Una ficha admite anotaciones de odontograma durante 24 horas desde su
    creacion. Despues, `POST /fichas-clinicas/:id/piezas` responde 403 y no
    escribe nada: lo observado otro dia va en una ficha nueva.

    Para envejecer una ficha hay que tocar `creado_en`, y la tabla es
    append-only: se desactivan sus triggers SOLO dentro de la transaccion que lo
    hace, y la prueba de inmutabilidad del bloque 8 sigue cubriendo el resto.
  */
  describe('12. Cerrojo de 24 horas', () => {
    async function envejecer(fichaId: string, horas: number): Promise<void> {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          'ALTER TABLE "fichas_clinicas" DISABLE TRIGGER USER',
        );
        await tx.$executeRawUnsafe(
          `UPDATE "fichas_clinicas" SET creado_en = now() - interval '${horas} hours' WHERE id = '${fichaId}'`,
        );
        await tx.$executeRawUnsafe(
          'ALTER TABLE "fichas_clinicas" ENABLE TRIGGER USER',
        );
      });
    }

    const anotar = (ficha: string) =>
      postCon(sesionDoctorA, `/fichas-clinicas/${ficha}/piezas`, {
        numeroPieza: 21,
        estado: 'CARIES',
      });

    it('a las 23 horas todavia se anota: 201', async () => {
      const ficha = await crearFichaDeA('cerrojo: dentro del plazo');
      await envejecer(ficha, 23);

      await anotar(ficha).expect(201);
    });

    it('a las 25 horas: 403, mensaje explicito y nada escrito', async () => {
      const ficha = await crearFichaDeA('cerrojo: fuera del plazo');
      await envejecer(ficha, 25);

      const res = await anotar(ficha).expect(403);

      expect(res.body.message).toMatch(/24 horas/u);
      expect(
        await prisma.odontogramaPieza.count({
          where: { fichaClinicaId: ficha },
        }),
      ).toBe(0);
    });

    it('la ficha vencida de OTRO doctor sigue siendo 404: no se revela su edad', async () => {
      const ficha = await crearFichaDeA('cerrojo: ajena y vencida');
      await envejecer(ficha, 48);

      await postCon(sesionDoctorB, `/fichas-clinicas/${ficha}/piezas`, {
        numeroPieza: 21,
        estado: 'CARIES',
      }).expect(404);
    });

    it('lo observado hoy va en una ficha nueva: confirmar sigue funcionando', async () => {
      await postCon(sesionDoctorA, '/documentacion-clinica/confirmar', {
        pacienteId,
        diagnostico: 'consulta de hoy tras el cerrojo',
        hallazgos: [{ numeroPieza: 21, estado: 'OBTURADA' }],
      }).expect(201);
    });
  });
});
