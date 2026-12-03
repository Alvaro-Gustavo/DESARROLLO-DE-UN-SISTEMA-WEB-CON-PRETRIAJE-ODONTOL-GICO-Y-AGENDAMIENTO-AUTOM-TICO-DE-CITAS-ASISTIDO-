import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
// El paquete no reexporta este tipo desde su indice.
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import {
  EstadoCita,
  PrismaClient,
  RolUsuario,
  TipoMovimientoFinanciero,
} from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types';

import { AppModule } from '../src/app.module';
import { RELOJ } from '../src/shared/domain/ports/reloj.port';
import { PARAMETROS_ARGON2ID } from '../src/modules/auth/infrastructure/services/argon2-password-hasher.adapter';

/**
 * Pruebas E2E del tramite de reprogramacion (RN-12, RN-13).
 *
 * LA TABLA `solicitudes_reprogramacion` EXISTIA DESDE LA FASE 1 SIN UNA SOLA
 * LINEA DE CODIGO QUE LA TOCARA. Esta suite es la primera que escribe en ella, y
 * el bloque 0 empieza comprobando que la estructura sobre la que se construyo
 * sigue siendo la que se documento — porque todo lo demas depende de eso.
 *
 *   BLOQUE 0 — Precondiciones de esquema. Los cuatro CHECK y, sobre todo, el
 *   indice unico PARCIAL que garantiza una sola solicitud pendiente por cita. Si
 *   alguien lo borrara, el bloque 4 seguiria pasando por casualidad hasta el
 *   primer doble clic en produccion.
 *
 *   BLOQUE 1 — El camino que funciona, y que la fila queda.
 *
 *   BLOQUE 2 — EL IDOR. Una cita ajena y una inexistente dan la MISMA respuesta.
 *   Es la unica propiedad de seguridad propia de este modulo.
 *
 *   BLOQUE 3 — El umbral de las 24 h contra la base, con reloj inyectado.
 *
 *   BLOQUE 4 — La unicidad de la solicitud pendiente, demostrada con peticiones
 *   SIMULTANEAS. Un `SELECT` previo pasaria esta prueba en secuencia y fallaria
 *   en concurrencia; por eso se lanzan a la vez.
 *
 *   BLOQUE 5 — RN-13 y los estados.
 *
 *   BLOQUES 8 a 13 — LA MITAD DE RECEPCION. La bandeja, la resolucion, el limite
 *   de dos aplicado de verdad sobre una cadena real de citas, la conservacion del
 *   ledger y las dos carreras: dos recepcionistas sobre el mismo tramite y dos
 *   tramites hacia la misma franja.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * EL RELOJ SE INYECTA, Y ES LO QUE HACE QUE EL UMBRAL NO SEA INTERMITENTE
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Sin esto, probar «exactamente 24 h» end to end seria una carrera perdida: se
 * crearia la cita a `now + 24 h`, y cuando la peticion llegara al caso de uso ya
 * habrian pasado unos milisegundos, asi que faltarian 23 h 59 min 59,99 s y el
 * borde quedaria del lado del rechazo. La prueba pasaria o no segun la carga de
 * la maquina — exactamente la clase de prueba que hay que evitar.
 *
 * Con el puerto sobrescrito por un doble mutable, «ahora» es un valor fijo que la
 * prueba elige, y el borde se evalua con precision de milisegundo. El doble
 * arranca devolviendo la hora real, asi que todo lo que no toca el umbral —la
 * sesion, los tokens— se comporta como siempre.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.reprog.admin@duodent.test';
const EMAIL_RECEPCION = 'e2e.reprog.recepcion@duodent.test';
const EMAIL_ODONTOLOGO = 'e2e.reprog.odontologo@duodent.test';
const EMAIL_PACIENTE = 'e2e.reprog.paciente@duodent.test';
const EMAIL_PACIENTE_B = 'e2e.reprog.paciente.b@duodent.test';
/** Rol PACIENTE pero SIN fila en `pacientes`: la distincion ROL / PERFIL. */
const EMAIL_SIN_FICHA = 'e2e.reprog.sinficha@duodent.test';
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

const HORA = 3_600_000;
const MINUTO = 60_000;

/** Instante de referencia de la suite. Lejano, para no chocar con otras citas. */
const T0 = new Date('2027-06-14T15:00:00.000Z');

/** Reloj mutable: el doble que sustituye a `RelojSistema`. */
class RelojDePrueba {
  private fijado: Date | null = null;

  ahora(): Date {
    return this.fijado ?? new Date();
  }

  fijar(instante: Date): void {
    this.fijado = instante;
  }

  liberar(): void {
    this.fijado = null;
  }
}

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

interface SolicitudRespuesta {
  readonly id: string;
  readonly citaId: string;
  readonly motivo: string;
  readonly estado: string;
  readonly citaNuevaId: string | null;
  readonly creadoEn: string;
}

describe('Tramite de reprogramacion del paciente (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  const reloj = new RelojDePrueba();

  const ids: Record<string, string> = {};
  let doctorId: string;
  let pacienteId: string;
  let pacienteBId: string;
  let tipoTratamientoId: string;

  let sesionPaciente: Sesion;
  let sesionPacienteB: Sesion;
  let sesionRecepcion: Sesion;
  let sesionOdontologo: Sesion;
  let sesionAdmin: Sesion;
  let sesionSinFicha: Sesion;

  /** Minutos usados, para que cada cita de la suite caiga en su propia franja. */
  let desplazamiento = 0;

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
      .overrideProvider(RELOJ)
      .useValue(reloj)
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
        numeroColegiatura: 'REPROG-2222',
      },
    });
    doctorId = doctor.id;

    const pa = await prisma.paciente.create({
      data: {
        usuarioId: ids[EMAIL_PACIENTE],
        responsableUsuarioId: ids[EMAIL_PACIENTE],
        nombreCompleto: 'Paciente Que Reprograma',
        fechaNacimiento: new Date('1991-02-11T00:00:00.000Z'),
        telefonoContacto: null,
      },
    });
    pacienteId = pa.id;

    const pb = await prisma.paciente.create({
      data: {
        usuarioId: ids[EMAIL_PACIENTE_B],
        responsableUsuarioId: ids[EMAIL_PACIENTE_B],
        nombreCompleto: 'Paciente Ajeno Reprog',
        fechaNacimiento: new Date('1988-07-30T00:00:00.000Z'),
        telefonoContacto: null,
      },
    });
    pacienteBId = pb.id;

    const tipo = await prisma.tipoTratamiento.create({
      data: {
        doctorId,
        nombre: 'Control de reprogramaciones',
        precioBase: '150.00',
        duracionMinutos: 30,
      },
    });
    tipoTratamientoId = tipo.id;

    sesionPaciente = await sesionDe(EMAIL_PACIENTE);
    sesionPacienteB = await sesionDe(EMAIL_PACIENTE_B);
    sesionRecepcion = await sesionDe(EMAIL_RECEPCION);
    sesionOdontologo = await sesionDe(EMAIL_ODONTOLOGO);
    sesionAdmin = await sesionDe(EMAIL_ADMIN);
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

  afterEach(() => {
    // Que una prueba no herede el instante fijado por la anterior.
    reloj.liberar();
  });

  // -------------------------------------------------------------------------
  // Utilidades
  // -------------------------------------------------------------------------

  /**
   * Comprueba que la estructura de la fase 1 sigue en su sitio.
   *
   * SE HACE ANTES DE TODO LO DEMAS porque el resto de la suite da por buenas unas
   * garantias del motor. Si el indice unico parcial no estuviera, el bloque 4
   * pasaria igualmente en la primera ejecucion y el defecto —dos tramites para la
   * misma cita— solo aparecerta con dos peticiones realmente simultaneas.
   */
  async function verificarEsquema(): Promise<void> {
    const checks = await prisma.$queryRawUnsafe<Array<{ conname: string }>>(
      `SELECT conname FROM pg_constraint
        WHERE conrelid = 'solicitudes_reprogramacion'::regclass AND contype = 'c'
        ORDER BY conname`,
    );

    expect(checks.map((c) => c.conname)).toEqual([
      'chk_cita_nueva_distinta',
      'chk_cita_nueva_solo_si_aprobada',
      'chk_resolucion_coherente',
    ]);

    const indices = await prisma.$queryRawUnsafe<
      Array<{ indexname: string; indexdef: string }>
    >(
      `SELECT indexname, indexdef FROM pg_indexes
        WHERE tablename = 'solicitudes_reprogramacion'
        ORDER BY indexname`,
    );

    const unico = indices.find(
      (i) => i.indexname === 'idx_solicitud_reprog_una_pendiente',
    );

    expect(unico).toBeDefined();
    // UNIQUE y PARCIAL: las resueltas no estorban, y pueden haber varias por cita
    // a lo largo de las dos reprogramaciones que RN-13 permite.
    expect(unico?.indexdef).toContain('UNIQUE');
    expect(unico?.indexdef).toContain("estado = 'PENDIENTE'");

    // Y el tope de RN-13 en la tabla de citas.
    const limite = await prisma.$queryRawUnsafe<Array<{ def: string }>>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid = 'citas'::regclass AND conname = 'chk_limite_reprogramaciones'`,
    );

    expect(limite).toHaveLength(1);
    expect(limite[0].def).toContain('<= 2');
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

    const citas = await prisma.cita.findMany({
      where: {
        OR: [
          { doctorId: { in: idsDoctores } },
          { pacienteId: { in: idsPacientes } },
        ],
      },
      select: { id: true },
    });

    /*
      ORDEN OBLIGATORIO POR LAS FK, TODAS `ON DELETE RESTRICT`:
      transacciones -> solicitudes -> citas -> tipos -> doctor/paciente -> ...

      Y EL LEDGER EXIGE DESACTIVAR SU TRIGGER. `transacciones_financieras` es
      append-only: un trigger rechaza DELETE con SQLSTATE 23001. Eso es lo
      correcto en produccion y un problema aqui, porque esta suite asienta un PAGO
      para demostrar que la reprogramacion NO lo toca. Se desactiva, se limpia y se
      vuelve a activar en un `finally` — lo del `finally` no es cosmetica: dejar la
      tabla sin trigger convertiria cualquier prueba futura de su inmutabilidad en
      un falso verde. Misma tecnica que `transacciones.e2e-spec.ts`.
    */
    const idsCitas = citas.map((c) => c.id);

    await prisma.$executeRawUnsafe(
      'ALTER TABLE "transacciones_financieras" DISABLE TRIGGER USER',
    );

    try {
      await prisma.transaccionFinanciera.deleteMany({
        where: {
          OR: [
            { citaId: { in: idsCitas } },
            { pacienteId: { in: idsPacientes } },
          ],
        },
      });
    } finally {
      await prisma.$executeRawUnsafe(
        'ALTER TABLE "transacciones_financieras" ENABLE TRIGGER USER',
      );
    }

    await prisma.solicitudReprogramacion.deleteMany({
      where: { citaId: { in: idsCitas } },
    });
    // Las sucesoras apuntan a su origen con `cita_origen_id` (RESTRICT), asi que
    // se borran las citas de la cadena antes que sus origenes. `deleteMany` no
    // garantiza orden, asi que se recorre de la mas nueva a la mas vieja.
    const enCadena = await prisma.cita.findMany({
      where: { id: { in: idsCitas } },
      select: { id: true, creadoEn: true },
      orderBy: { creadoEn: 'desc' },
    });
    for (const cita of enCadena) {
      await prisma.cita.delete({ where: { id: cita.id } });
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
      .send({ email, password: PASSWORD });

    const cookieSesion = leerCookie(
      cabecerasDe(login),
      COOKIE_SESION,
    ) as string;

    return { cookieSesion, csrf };
  }

  /**
   * Crea una cita en la base, en una franja propia.
   *
   * CADA CITA OCUPA SU PROPIA FRANJA porque el `EXCLUDE USING gist` del doctor no
   * admite solapamientos: sin el desplazamiento, la segunda cita de la suite
   * fallaria con un 23P01 y el error no tendria nada que ver con lo que se prueba.
   */
  async function crearCita(opciones: {
    inicio: Date;
    estado?: EstadoCita;
    pacienteDe?: string;
    veces?: number;
  }): Promise<string> {
    desplazamiento += 60;
    const inicio = new Date(opciones.inicio.getTime() + desplazamiento * MINUTO);

    const cita = await prisma.cita.create({
      data: {
        pacienteId: opciones.pacienteDe ?? pacienteId,
        doctorId,
        tipoTratamientoId,
        fechaHoraInicio: inicio,
        fechaHoraFin: new Date(inicio.getTime() + 30 * MINUTO),
        estado: opciones.estado ?? EstadoCita.AGENDADA,
        vecesReprogramada: opciones.veces ?? 0,
        creadoPor: ids[EMAIL_ADMIN],
      },
    });

    return cita.id;
  }

  const solicitar = (
    sesion: Sesion,
    citaId: string,
    cuerpo: Record<string, unknown> = { motivo: 'Viaje de trabajo' },
  ) =>
    request(app.getHttpServer())
      .post(`/citas/${citaId}/reprogramaciones`)
      .set(
        'Cookie',
        `${COOKIE_SESION}=${sesion.cookieSesion}; ${COOKIE_CSRF}=${sesion.csrf}`,
      )
      .set('x-csrf-token', sesion.csrf)
      .send(cuerpo);

  const listarBandeja = (sesion: Sesion, query = '') =>
    request(app.getHttpServer())
      .get(`/reprogramaciones${query}`)
      .set(
        'Cookie',
        `${COOKIE_SESION}=${sesion.cookieSesion}; ${COOKIE_CSRF}=${sesion.csrf}`,
      );

  const resolverSolicitud = (
    sesion: Sesion,
    solicitudId: string,
    cuerpo: Record<string, unknown>,
  ) =>
    request(app.getHttpServer())
      .patch(`/reprogramaciones/${solicitudId}/resolucion`)
      .set(
        'Cookie',
        `${COOKIE_SESION}=${sesion.cookieSesion}; ${COOKIE_CSRF}=${sesion.csrf}`,
      )
      .set('x-csrf-token', sesion.csrf)
      .send(cuerpo);

  /** Crea una cita movible y su solicitud pendiente. Devuelve los dos ids. */
  async function citaConSolicitud(
    opciones: { veces?: number; estado?: EstadoCita } = {},
  ): Promise<{ citaId: string; solicitudId: string }> {
    reloj.fijar(T0);
    const citaId = await crearCita({
      inicio: new Date(T0.getTime() + 72 * HORA),
      veces: opciones.veces,
      estado: opciones.estado,
    });

    const respuesta = await solicitar(sesionPaciente, citaId).expect(201);

    return {
      citaId,
      solicitudId: (respuesta.body as SolicitudRespuesta).id,
    };
  }

  /** Una franja libre, desplazada para no chocar con las citas ya creadas. */
  function franjaLibre(diasDesdeT0: number): string {
    desplazamiento += 60;
    return new Date(
      T0.getTime() + diasDesdeT0 * 24 * HORA + desplazamiento * MINUTO,
    ).toISOString();
  }

  // =========================================================================
  describe('1. El camino que funciona', () => {
    it('el paciente solicita y la fila queda PENDIENTE', async () => {
      reloj.fijar(T0);
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
      });

      const respuesta = await solicitar(sesionPaciente, citaId, {
        motivo: '  Tengo un viaje de trabajo esa semana  ',
      }).expect(201);

      const cuerpo = respuesta.body as SolicitudRespuesta;

      expect(cuerpo.citaId).toBe(citaId);
      expect(cuerpo.estado).toBe('PENDIENTE');
      expect(cuerpo.citaNuevaId).toBeNull();
      // Recortado por el DTO y por el value object.
      expect(cuerpo.motivo).toBe('Tengo un viaje de trabajo esa semana');

      const fila = await prisma.solicitudReprogramacion.findUnique({
        where: { id: cuerpo.id },
      });

      expect(fila).not.toBeNull();
      // SE FIRMA CON EL USUARIO, no con el pacienteId: `solicitado_por` apunta a
      // `usuarios` y lo que la tabla registra es quien pulso.
      expect(fila?.solicitadoPor).toBe(ids[EMAIL_PACIENTE]);
      expect(fila?.resueltoPor).toBeNull();
      expect(fila?.resueltoEn).toBeNull();
    });

    /*
      SOLICITAR NO MUEVE NI LIBERA LA CITA, y conviene fijarlo: liberar la franja
      al solicitar le costaria al paciente el horario que ya tenia a cambio de una
      alternativa que nadie ha confirmado.
    */
    it('la cita original no se toca', async () => {
      reloj.fijar(T0);
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
      });

      const antes = await prisma.cita.findUnique({ where: { id: citaId } });
      await solicitar(sesionPaciente, citaId).expect(201);
      const despues = await prisma.cita.findUnique({ where: { id: citaId } });

      expect(despues?.estado).toBe(antes?.estado);
      expect(despues?.fechaHoraInicio).toEqual(antes?.fechaHoraInicio);
      expect(despues?.vecesReprogramada).toBe(antes?.vecesReprogramada);
    });

    it('CONFIRMADA tambien admite el tramite', async () => {
      reloj.fijar(T0);
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
        estado: EstadoCita.CONFIRMADA,
      });

      await solicitar(sesionPaciente, citaId).expect(201);
    });
  });

  // =========================================================================
  describe('2. IDOR: una cita ajena y una inexistente son indistinguibles', () => {
    it('la cita de otro paciente responde 404', async () => {
      reloj.fijar(T0);
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
        pacienteDe: pacienteBId,
      });

      await solicitar(sesionPaciente, citaId).expect(404);
    });

    it('una cita inexistente responde 404', async () => {
      await solicitar(sesionPaciente, UUID_INEXISTENTE).expect(404);
    });

    /*
      EL CUERPO TAMBIEN ES IDENTICO, no solo el codigo. Si los mensajes difirieran,
      la distincion seguiria ahi para quien los lea — y recorrer identificadores
      para quedarse con los que dan un texto distinto es el mismo ataque.
    */
    it('y el cuerpo de las dos respuestas es el mismo', async () => {
      reloj.fijar(T0);
      const ajena = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
        pacienteDe: pacienteBId,
      });

      const respuestaAjena = await solicitar(sesionPaciente, ajena).expect(404);
      const respuestaInexistente = await solicitar(
        sesionPaciente,
        UUID_INEXISTENTE,
      ).expect(404);

      expect(respuestaAjena.body.message).toBe(
        respuestaInexistente.body.message,
      );
    });

    it('la solicitud sobre una cita ajena NO se escribe', async () => {
      reloj.fijar(T0);
      const ajena = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
        pacienteDe: pacienteBId,
      });

      await solicitar(sesionPaciente, ajena).expect(404);

      const filas = await prisma.solicitudReprogramacion.findMany({
        where: { citaId: ajena },
      });

      expect(filas).toHaveLength(0);
    });

    /*
      UNA CITA AJENA Y ADEMAS CANCELADA SIGUE DANDO 404 Y NO 409. Si diera el
      conflicto de estado, el codigo de respuesta estaria revelando en que estado
      esta la cita de otra persona.
    */
    it('una cita ajena y cancelada sigue dando 404, no 409', async () => {
      reloj.fijar(T0);
      const ajena = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
        pacienteDe: pacienteBId,
        estado: EstadoCita.CANCELADA,
      });

      await solicitar(sesionPaciente, ajena).expect(404);
    });
  });

  // =========================================================================
  describe('3. RBAC: solo el paciente solicita', () => {
    /*
      ES LA PRIMERA VEZ QUE RECEPCION Y SUPERADMIN QUEDAN FUERA DE UNA ESCRITURA.
      No es desconfianza: es autoria. La fila significa «el paciente pidio esto», y
      una firmada por recepcion no distingue la peticion del paciente de la
      iniciativa del consultorio — que es RN-11 y tiene otras consecuencias.
    */
    it.each([
      ['recepcion', () => sesionRecepcion],
      ['el odontologo', () => sesionOdontologo],
      ['superadmin', () => sesionAdmin],
    ])('%s no puede solicitar', async (_quien, obtener) => {
      reloj.fijar(T0);
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
      });

      // 403 del RolesGuard, que corta antes del caso de uso.
      await solicitar(obtener(), citaId).expect(403);

      const filas = await prisma.solicitudReprogramacion.findMany({
        where: { citaId },
      });

      expect(filas).toHaveLength(0);
    });

    it('sin sesion responde 401', async () => {
      reloj.fijar(T0);
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
      });

      await request(app.getHttpServer())
        .post(`/citas/${citaId}/reprogramaciones`)
        .send({ motivo: 'Viaje' })
        .expect(401);
    });

    /*
      ROL PACIENTE PERO SIN FICHA: la distincion ROL / PERFIL. Una cuenta puede
      existir antes de que recepcion le abra el expediente, y sin ficha no hay
      citas que reprogramar. 403 con mensaje, porque es informacion sobre su propia
      cuenta y lo accionable es concreto.
    */
    it('un paciente sin ficha recibe 403', async () => {
      reloj.fijar(T0);
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
      });

      const respuesta = await solicitar(sesionSinFicha, citaId).expect(403);

      expect(respuesta.body.message).toContain('ficha de paciente');
    });

    it('sin cabecera CSRF responde 403', async () => {
      reloj.fijar(T0);
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
      });

      await request(app.getHttpServer())
        .post(`/citas/${citaId}/reprogramaciones`)
        .set('Cookie', `${COOKIE_SESION}=${sesionPaciente.cookieSesion}`)
        .send({ motivo: 'Viaje' })
        .expect(403);
    });
  });

  // =========================================================================
  describe('4. El umbral de las 24 h contra la base', () => {
    /*
      EL BORDE EXACTO, CON PRECISION DE MILISEGUNDO. Es posible porque el reloj
      esta inyectado: la cita empieza en `T + 24 h` y «ahora» es exactamente `T`.
      Sin el doble, los milisegundos de la peticion habrian empujado el caso al
      lado del rechazo y la prueba habria sido intermitente.
    */
    it('a EXACTAMENTE 24 h se acepta', async () => {
      const inicio = new Date(T0.getTime() + 24 * HORA);
      const citaId = await crearCita({ inicio });

      // El desplazamiento de franja de `crearCita` se compensa fijando el reloj
      // al instante correspondiente, para que falten 24 h justas.
      const cita = await prisma.cita.findUnique({ where: { id: citaId } });
      reloj.fijar(new Date(cita!.fechaHoraInicio.getTime() - 24 * HORA));

      await solicitar(sesionPaciente, citaId).expect(201);
    });

    it('un milisegundo por debajo se rechaza con 403', async () => {
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 24 * HORA),
      });

      const cita = await prisma.cita.findUnique({ where: { id: citaId } });
      reloj.fijar(new Date(cita!.fechaHoraInicio.getTime() - 24 * HORA + 1));

      const respuesta = await solicitar(sesionPaciente, citaId).expect(403);

      /*
        EL MENSAJE SI LLEGA, y es la razon de que este error sea 403 y no 409. El
        filtro global sustituye el texto de todo 409 por uno de categoria; con un
        409 el paciente leeria «La operacion entra en conflicto con el estado
        actual del recurso» y no sabria que hacer.
      */
      expect(respuesta.body.message).toContain('24 h');
      expect(respuesta.body.message).toContain('consultorio');
    });

    it('a 23 h 59 min se rechaza', async () => {
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 24 * HORA),
      });

      const cita = await prisma.cita.findUnique({ where: { id: citaId } });
      reloj.fijar(
        new Date(cita!.fechaHoraInicio.getTime() - (23 * HORA + 59 * MINUTO)),
      );

      await solicitar(sesionPaciente, citaId).expect(403);
    });

    it('a 24 h 01 min se acepta', async () => {
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 24 * HORA),
      });

      const cita = await prisma.cita.findUnique({ where: { id: citaId } });
      reloj.fijar(
        new Date(cita!.fechaHoraInicio.getTime() - (24 * HORA + MINUTO)),
      );

      await solicitar(sesionPaciente, citaId).expect(201);
    });

    it('una cita ya pasada se rechaza', async () => {
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 24 * HORA),
      });

      const cita = await prisma.cita.findUnique({ where: { id: citaId } });
      reloj.fijar(new Date(cita!.fechaHoraInicio.getTime() + HORA));

      await solicitar(sesionPaciente, citaId).expect(403);
    });

    it('nada se escribe cuando se rechaza por plazo', async () => {
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 24 * HORA),
      });

      const cita = await prisma.cita.findUnique({ where: { id: citaId } });
      reloj.fijar(new Date(cita!.fechaHoraInicio.getTime() - 2 * HORA));

      await solicitar(sesionPaciente, citaId).expect(403);

      const filas = await prisma.solicitudReprogramacion.findMany({
        where: { citaId },
      });

      expect(filas).toHaveLength(0);
    });
  });

  // =========================================================================
  describe('5. Una sola solicitud pendiente por cita', () => {
    it('la segunda solicitud secuencial responde 409', async () => {
      reloj.fijar(T0);
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
      });

      await solicitar(sesionPaciente, citaId).expect(201);
      await solicitar(sesionPaciente, citaId, { motivo: 'Otro motivo' }).expect(
        409,
      );

      const filas = await prisma.solicitudReprogramacion.findMany({
        where: { citaId },
      });

      expect(filas).toHaveLength(1);
    });

    /*
      ────────────────────────────────────────────────────────────────────────
      LA PRUEBA QUE DE VERDAD IMPORTA DE ESTE BLOQUE: CINCO A LA VEZ.
      ────────────────────────────────────────────────────────────────────────

      La version secuencial de arriba pasaria tambien con un `SELECT` previo en el
      adaptador, porque en secuencia el primero ya habria escrito. Lanzadas a la
      vez, las cinco consultarian, ninguna encontraria nada y las cinco
      insertarian: recepcion coordinaria cinco veces el mismo cambio con el
      odontologo.

      Lo que lo impide es `idx_solicitud_reprog_una_pendiente`, un indice unico
      PARCIAL: cuatro inserciones fallan en el motor y el adaptador traduce la
      violacion. Misma tecnica que el EXCLUDE para el solapamiento y que la clave
      primaria de `claves_idempotencia` para el doble cobro — la garantia la da
      PostgreSQL.
    */
    it('cinco solicitudes SIMULTANEAS producen una sola fila', async () => {
      reloj.fijar(T0);
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
      });

      const respuestas = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          solicitar(sesionPaciente, citaId, { motivo: `Intento ${i}` }),
        ),
      );

      const creadas = respuestas.filter((r) => r.status === 201);
      const conflictos = respuestas.filter((r) => r.status === 409);

      expect(creadas).toHaveLength(1);
      expect(conflictos).toHaveLength(4);

      const filas = await prisma.solicitudReprogramacion.findMany({
        where: { citaId },
      });

      expect(filas).toHaveLength(1);
    });

    /*
      UNA RESUELTA NO ESTORBA, que es el motivo de que el indice sea PARCIAL. A lo
      largo de las dos reprogramaciones que RN-13 permite puede haber varias
      solicitudes por cita; lo unico unico es la PENDIENTE.
    */
    it('tras resolver la primera, se puede solicitar otra vez', async () => {
      reloj.fijar(T0);
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
      });

      const primera = await solicitar(sesionPaciente, citaId).expect(201);

      await prisma.solicitudReprogramacion.update({
        where: { id: (primera.body as SolicitudRespuesta).id },
        data: {
          estado: 'RECHAZADA',
          resueltoPor: ids[EMAIL_RECEPCION],
          resueltoEn: new Date(),
          observacion: 'Sin huecos esa semana',
        },
      });

      await solicitar(sesionPaciente, citaId, {
        motivo: 'Insisto, es importante',
      }).expect(201);

      const filas = await prisma.solicitudReprogramacion.findMany({
        where: { citaId },
      });

      expect(filas).toHaveLength(2);
    });
  });

  // =========================================================================
  describe('6. RN-13 y los estados', () => {
    it.each([0, 1])(
      'con %i reprogramaciones previas se acepta',
      async (veces) => {
        reloj.fijar(T0);
        const citaId = await crearCita({
          inicio: new Date(T0.getTime() + 72 * HORA),
          veces,
        });

        await solicitar(sesionPaciente, citaId).expect(201);
      },
    );

    it('con 2 se rechaza con 403 y el mensaje lo dice', async () => {
      reloj.fijar(T0);
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
        veces: 2,
      });

      const respuesta = await solicitar(sesionPaciente, citaId).expect(403);

      expect(respuesta.body.message).toContain('2 veces');
    });

    it.each([
      EstadoCita.RESERVADA,
      EstadoCita.CHECKIN,
      EstadoCita.EN_ATENCION,
      EstadoCita.COMPLETADA,
      EstadoCita.CANCELADA,
      EstadoCita.NO_ASISTIO,
      EstadoCita.EXPIRADA,
    ])('el estado %s se rechaza con 409', async (estado) => {
      reloj.fijar(T0);
      const inicio = new Date(T0.getTime() + 72 * HORA);
      // RESERVADA exige `reserva_expira_en` por chk_reservada_con_vencimiento.
      const extra =
        estado === EstadoCita.RESERVADA
          ? { reservaExpiraEn: new Date(inicio.getTime() - 48 * HORA) }
          : {};

      desplazamiento += 60;
      const inicioPropio = new Date(
        inicio.getTime() + desplazamiento * MINUTO,
      );

      const cita = await prisma.cita.create({
        data: {
          pacienteId,
          doctorId,
          tipoTratamientoId,
          fechaHoraInicio: inicioPropio,
          fechaHoraFin: new Date(inicioPropio.getTime() + 30 * MINUTO),
          estado,
          creadoPor: ids[EMAIL_ADMIN],
          ...extra,
        },
      });

      await solicitar(sesionPaciente, cita.id).expect(409);
    });
  });

  // =========================================================================
  describe('7. El cuerpo de la peticion', () => {
    it.each([
      ['vacio', { motivo: '' }],
      ['solo espacios', { motivo: '    ' }],
      ['ausente', {}],
      ['no texto', { motivo: 42 }],
      ['demasiado largo', { motivo: 'a'.repeat(501) }],
    ])('un motivo %s responde 400', async (_caso, cuerpo) => {
      reloj.fijar(T0);
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
      });

      await solicitar(sesionPaciente, citaId, cuerpo).expect(400);
    });

    it('acepta exactamente 500 caracteres', async () => {
      reloj.fijar(T0);
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
      });

      await solicitar(sesionPaciente, citaId, {
        motivo: 'a'.repeat(500),
      }).expect(201);
    });

    /*
      CAMPOS DE SOBRA SE RECHAZAN, no se ignoran. `forbidNonWhitelisted` lo hace, y
      aqui importa mas que en otros sitios: `solicitadoPor` y `estado` se resuelven
      en el servidor, y aceptarlos en silencio haria creer al cliente que viajaron.
    */
    it.each(['solicitadoPor', 'estado', 'citaNuevaId', 'citaId'])(
      'el campo de sobra «%s» responde 400',
      async (campo) => {
        reloj.fijar(T0);
        const citaId = await crearCita({
          inicio: new Date(T0.getTime() + 72 * HORA),
        });

        await solicitar(sesionPaciente, citaId, {
          motivo: 'Viaje',
          [campo]: 'cualquier-cosa',
        }).expect(400);
      },
    );

    it('un citaId que no es UUID responde 400', async () => {
      await solicitar(sesionPaciente, 'no-es-uuid').expect(400);
    });
  });

  // =========================================================================
  describe('8. La bandeja de recepcion', () => {
    it('lista los pendientes con los datos que recepcion necesita', async () => {
      const { citaId, solicitudId } = await citaConSolicitud();

      const respuesta = await listarBandeja(sesionRecepcion).expect(200);
      const fila = (
        respuesta.body.items as Array<Record<string, unknown>>
      ).find((f) => f.id === solicitudId);

      expect(fila).toBeDefined();
      expect(fila?.citaId).toBe(citaId);
      // El nombre del paciente viene resuelto: sin el, la bandeja obligaria a
      // recepcion a abrir otra pantalla para saber de quien habla.
      expect(fila?.nombrePaciente).toBe('Paciente Que Reprograma');
      expect(fila?.vecesReprogramada).toBe(0);
      expect(fila?.admiteOtraReprogramacion).toBe(true);
    });

    /*
      LA BANDEJA AVISA CUANDO YA NO ADMITE OTRA, y es lo que evita que recepcion
      prometa al telefono un traslado que el sistema va a denegar. El dato sale del
      tope del value object, no de un `< 2` escrito en la respuesta.
    */
    it('avisa cuando la cita agoto sus traslados', async () => {
      /*
        EL CONTADOR SE SUBE DESPUES DE SOLICITAR, y no es un atajo del fixture: es
        el UNICO camino por el que este estado puede existir.

        La primera version de esta prueba creaba la cita ya con 2 y pedia la
        solicitud — y fallo, porque la politica del paciente tambien evalua el
        limite y le devuelve un 403. Es decir: **un tramite pendiente sobre una
        cita agotada solo puede aparecer si el contador sube MIENTRAS el tramite
        espera**, por otra solicitud resuelta en paralelo.

        Que el fixture resultara imposible es la prueba de que el limite muerde en
        los dos actos, y la razon por la que `evaluarAplicacion` revalida el
        contador al resolver en vez de confiar en lo que se comprobo al solicitar.
      */
      const { citaId, solicitudId } = await citaConSolicitud({ veces: 1 });

      await prisma.cita.update({
        where: { id: citaId },
        data: { vecesReprogramada: 2 },
      });

      const respuesta = await listarBandeja(sesionRecepcion).expect(200);
      const fila = (
        respuesta.body.items as Array<Record<string, unknown>>
      ).find((f) => f.id === solicitudId);

      expect(fila?.vecesReprogramada).toBe(2);
      expect(fila?.admiteOtraReprogramacion).toBe(false);
    });

    /*
      MAS ANTIGUAS PRIMERO. No es estetica: un tramite que envejece es un paciente
      esperando una llamada mientras su cita se acerca, hasta que el plazo lo
      vuelve irresoluble. Se comprueba sobre las propias filas creadas.
    */
    it('ordena de mas antigua a mas reciente', async () => {
      const primera = await citaConSolicitud();
      const segunda = await citaConSolicitud();

      const respuesta = await listarBandeja(sesionRecepcion, '?tamanoPagina=100')
        .expect(200);
      const ids = (respuesta.body.items as Array<{ id: string }>).map(
        (f) => f.id,
      );

      expect(ids.indexOf(primera.solicitudId)).toBeLessThan(
        ids.indexOf(segunda.solicitudId),
      );
    });

    it('pagina y devuelve el total', async () => {
      await citaConSolicitud();
      await citaConSolicitud();

      const respuesta = await listarBandeja(
        sesionRecepcion,
        '?pagina=1&tamanoPagina=1',
      ).expect(200);

      expect(respuesta.body.items).toHaveLength(1);
      expect(respuesta.body.total).toBeGreaterThanOrEqual(2);
      expect(respuesta.body.tamanoPagina).toBe(1);
      expect(respuesta.body.totalPaginas).toBe(respuesta.body.total);
    });

    it('un tamanoPagina desmedido se rechaza con 400 (ASVS V13.2.2)', async () => {
      await listarBandeja(sesionRecepcion, '?tamanoPagina=1000000').expect(400);
    });

    /*
      EL PACIENTE RECIBE 403 AQUI, NO 404, y conviene explicar la diferencia con la
      prueba unitaria: el `RolesGuard` corta por rol ANTES de llegar al caso de
      uso, y responde 403. El 404 del caso de uso es la segunda capa (ASVS
      V4.1.3), que solo se ejerce si alguien quitara el decorador. Las dos existen
      a proposito y ninguna sustituye a la otra.
    */
    it.each([
      ['el paciente', () => sesionPaciente],
      ['el odontologo', () => sesionOdontologo],
    ])('%s no puede ver la bandeja', async (_quien, obtener) => {
      await listarBandeja(obtener()).expect(403);
    });

    it('superadmin si puede verla', async () => {
      await listarBandeja(sesionAdmin).expect(200);
    });

    it('sin sesion responde 401', async () => {
      await request(app.getHttpServer()).get('/reprogramaciones').expect(401);
    });
  });

  // =========================================================================
  describe('9. Aprobar: la cadena de citas', () => {
    it('crea la sucesora, cancela el origen y encadena las dos', async () => {
      const { citaId, solicitudId } = await citaConSolicitud();
      const nuevaHora = franjaLibre(10);

      const respuesta = await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'APROBADA',
        fechaHoraInicio: nuevaHora,
      }).expect(200);

      const citaNuevaId = respuesta.body.citaNuevaId as string;
      expect(citaNuevaId).not.toBeNull();
      expect(citaNuevaId).not.toBe(citaId);

      const origen = await prisma.cita.findUnique({ where: { id: citaId } });
      const sucesora = await prisma.cita.findUnique({
        where: { id: citaNuevaId },
      });

      // El origen libera su franja: CANCELADA esta excluida del EXCLUDE.
      expect(origen?.estado).toBe(EstadoCita.CANCELADA);
      // Y NO se marca como cancelacion tardia: esto es un traslado, no una
      // cancelacion, y marcarlo penalizaria al paciente por reprogramar (RN-09).
      expect(origen?.cancelacionTardia).toBe(false);

      expect(sucesora?.estado).toBe(EstadoCita.AGENDADA);
      expect(sucesora?.citaOrigenId).toBe(citaId);
      expect(sucesora?.vecesReprogramada).toBe(1);
      expect(sucesora?.fechaHoraInicio.toISOString()).toBe(nuevaHora);
      // Mismo paciente, mismo doctor, mismo tratamiento: es la misma atencion.
      expect(sucesora?.pacienteId).toBe(origen?.pacienteId);
      expect(sucesora?.doctorId).toBe(origen?.doctorId);
      expect(sucesora?.tipoTratamientoId).toBe(origen?.tipoTratamientoId);

      const solicitud = await prisma.solicitudReprogramacion.findUnique({
        where: { id: solicitudId },
      });

      expect(solicitud?.estado).toBe('APROBADA');
      expect(solicitud?.citaNuevaId).toBe(citaNuevaId);
      expect(solicitud?.resueltoPor).toBe(ids[EMAIL_RECEPCION]);
      expect(solicitud?.resueltoEn).not.toBeNull();
    });

    /*
      ──────────────────────────────────────────────────────────────────────────
      LA FRANJA NUEVA PUEDE SOLAPAR LA VIEJA. Es el caso mas comun del mostrador
      —mover una cita veinte minutos— y el que delata el orden de las escrituras.

      Si la sucesora se creara ANTES de cancelar el origen, el EXCLUDE la
      rechazaria contra su propia cita de origen y recepcion recibiria «esa franja
      esta ocupada» sobre la cita que esta moviendo. Cancelar primero libera la
      franja porque el predicado del indice excluye CANCELADA.
      ──────────────────────────────────────────────────────────────────────────
    */
    it('mover la cita 20 minutos funciona, aunque la franja solape la vieja', async () => {
      const { citaId, solicitudId } = await citaConSolicitud();
      const original = await prisma.cita.findUnique({ where: { id: citaId } });
      const veinteMinutosDespues = new Date(
        original!.fechaHoraInicio.getTime() + 20 * MINUTO,
      ).toISOString();

      const respuesta = await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'APROBADA',
        fechaHoraInicio: veinteMinutosDespues,
      }).expect(200);

      const sucesora = await prisma.cita.findUnique({
        where: { id: respuesta.body.citaNuevaId as string },
      });

      expect(sucesora?.fechaHoraInicio.toISOString()).toBe(veinteMinutosDespues);
    });

    it('la sucesora conserva la duracion del origen', async () => {
      const { citaId, solicitudId } = await citaConSolicitud();
      const original = await prisma.cita.findUnique({ where: { id: citaId } });
      const duracion =
        original!.fechaHoraFin.getTime() - original!.fechaHoraInicio.getTime();

      const respuesta = await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'APROBADA',
        fechaHoraInicio: franjaLibre(11),
      }).expect(200);

      const sucesora = await prisma.cita.findUnique({
        where: { id: respuesta.body.citaNuevaId as string },
      });

      expect(
        sucesora!.fechaHoraFin.getTime() - sucesora!.fechaHoraInicio.getTime(),
      ).toBe(duracion);
    });

    /*
      `fechaHoraFin` NO SE ACEPTA. Con `forbidNonWhitelisted` el campo de sobra da
      400, y eso cierra la via para convertir una limpieza de 30 min en una de 3 h
      al reprogramarla, sin pasar por el catalogo ni por el precio.
    */
    it('enviar fechaHoraFin responde 400', async () => {
      const { solicitudId } = await citaConSolicitud();

      await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'APROBADA',
        fechaHoraInicio: franjaLibre(12),
        fechaHoraFin: franjaLibre(12),
      }).expect(400);
    });

    it('aprobar sin franja responde 400', async () => {
      const { solicitudId } = await citaConSolicitud();

      await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'APROBADA',
      }).expect(400);
    });

    it('la franja ocupada por otra cita responde 409', async () => {
      const { solicitudId } = await citaConSolicitud();

      // Se ocupa una franja con otra cita del mismo doctor.
      reloj.fijar(T0);
      const ocupante = await crearCita({
        inicio: new Date(T0.getTime() + 200 * HORA),
      });
      const fila = await prisma.cita.findUnique({ where: { id: ocupante } });

      await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'APROBADA',
        fechaHoraInicio: fila!.fechaHoraInicio.toISOString(),
      }).expect(409);

      // Y el tramite sigue PENDIENTE: la transaccion no dejo nada a medias.
      const solicitud = await prisma.solicitudReprogramacion.findUnique({
        where: { id: solicitudId },
      });

      expect(solicitud?.estado).toBe('PENDIENTE');
      expect(solicitud?.resueltoPor).toBeNull();
    });
  });

  // =========================================================================
  describe('10. RN-13: el limite de dos, sobre una cadena real', () => {
    /*
      ESTA ES LA PRUEBA DEL LIMITE, Y SE HACE ENCADENANDO DE VERDAD: se aprueba
      una vez, se solicita y aprueba sobre la sucesora, y al tercer intento el
      sistema deniega. No se simula el contador — se llega a 2 moviendo la cita dos
      veces, que es como un paciente llegaria.
    */
    it('la TERCERA aprobacion se deniega sistematicamente', async () => {
      const { citaId, solicitudId } = await citaConSolicitud();

      // --- Traslado 1
      const primera = await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'APROBADA',
        fechaHoraInicio: franjaLibre(20),
      }).expect(200);
      const cita1 = primera.body.citaNuevaId as string;

      let fila = await prisma.cita.findUnique({ where: { id: cita1 } });
      expect(fila?.vecesReprogramada).toBe(1);

      // --- Traslado 2, solicitado sobre la sucesora
      const sol2 = await solicitar(sesionPaciente, cita1, {
        motivo: 'Me surgio otra vez',
      }).expect(201);
      const segunda = await resolverSolicitud(
        sesionRecepcion,
        (sol2.body as SolicitudRespuesta).id,
        { decision: 'APROBADA', fechaHoraInicio: franjaLibre(21) },
      ).expect(200);
      const cita2 = segunda.body.citaNuevaId as string;

      fila = await prisma.cita.findUnique({ where: { id: cita2 } });
      expect(fila?.vecesReprogramada).toBe(2);

      // --- Traslado 3: el paciente PUEDE solicitarlo...
      const sol3 = await solicitar(sesionPaciente, cita2, {
        motivo: 'Una ultima vez',
      });

      /*
        OJO AL MATIZ: la SOLICITUD ya se deniega, porque la politica del paciente
        tambien evalua el limite. Asi que el paciente recibe un 403 con el mensaje
        «ya se reprogramo 2 veces» sin llegar a molestar a recepcion — que es lo
        deseable. Se fija aqui para que quede claro que el limite muerde en los dos
        actos, no solo en el segundo.
      */
      expect(sol3.status).toBe(403);
      expect(sol3.body.message).toContain('2 veces');

      // Y la cadena quedo completa y trazable.
      const cadena = await prisma.cita.findMany({
        where: { id: { in: [citaId, cita1, cita2] } },
        select: { id: true, citaOrigenId: true, vecesReprogramada: true },
      });

      expect(cadena).toHaveLength(3);
      expect(cadena.find((c) => c.id === cita1)?.citaOrigenId).toBe(citaId);
      expect(cadena.find((c) => c.id === cita2)?.citaOrigenId).toBe(cita1);
    });

    /*
      Y SI LA SOLICITUD YA EXISTIERA ANTES DE AGOTAR EL LIMITE, recepcion tampoco
      puede aprobarla. Es el caso que el limite tiene que cubrir de verdad: dos
      solicitudes pendientes sobre citas distintas de la misma cadena, resueltas en
      orden. Se simula con el contador ya a 2 porque la via natural —tres
      traslados— la corta el paciente antes.
    */
    it('recepcion tampoco puede aprobar una cita que ya llego a 2', async () => {
      reloj.fijar(T0);
      const citaId = await crearCita({
        inicio: new Date(T0.getTime() + 72 * HORA),
        veces: 1,
      });
      const sol = await solicitar(sesionPaciente, citaId).expect(201);
      const solicitudId = (sol.body as SolicitudRespuesta).id;

      // El contador sube a 2 por otra via mientras el tramite espera.
      await prisma.cita.update({
        where: { id: citaId },
        data: { vecesReprogramada: 2 },
      });

      const respuesta = await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'APROBADA',
        fechaHoraInicio: franjaLibre(22),
      }).expect(403);

      expect(respuesta.body.message).toContain('2 veces');

      // Nada se movio.
      const origen = await prisma.cita.findUnique({ where: { id: citaId } });
      expect(origen?.estado).toBe(EstadoCita.AGENDADA);
      expect(
        await prisma.cita.count({ where: { citaOrigenId: citaId } }),
      ).toBe(0);
    });

    it('el CHECK del motor sigue siendo la red: 0..2', async () => {
      const limite = await prisma.$queryRawUnsafe<Array<{ def: string }>>(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE conrelid = 'citas'::regclass AND conname = 'chk_limite_reprogramaciones'`,
      );

      expect(limite[0].def).toContain('<= 2');
    });
  });

  // =========================================================================
  describe('11. El ledger: el adelanto NO se mueve', () => {
    /*
      ──────────────────────────────────────────────────────────────────────────
      LA PRUEBA QUE RESPALDA LA DECISION DEL LEDGER.

      RN-13 dice que «el adelanto se traslada integro», y lo que esta suite
      demuestra es que trasladarlo NO es asentar nada: el dinero no se mueve, se
      mueve la cita. Se asienta un PAGO del 30% sobre la cita de origen, se
      aprueba el traslado, y se comprueba que:

        - el asiento sigue existiendo, con el mismo id y el mismo monto;
        - su `cita_id` sigue apuntando a la cita de ORIGEN, ahora CANCELADA;
        - NO hay asiento nuevo: ni reembolso, ni cargo, ni ajuste;
        - el saldo del paciente es exactamente el mismo que antes.

      Una reversion habria significado que la clinica devolvio el dinero, y no lo
      devolvio. Ver el razonamiento largo en `reprogramaciones.errors.ts`.
      ──────────────────────────────────────────────────────────────────────────
    */
    it('el asiento del 30% sobrevive intacto y no aparece ninguno nuevo', async () => {
      const { citaId, solicitudId } = await citaConSolicitud();

      // Adelanto del 30% de 150.00 = 45.00, negativo porque un PAGO reduce deuda.
      const asiento = await prisma.transaccionFinanciera.create({
        data: {
          pacienteId,
          citaId,
          tipoMovimiento: TipoMovimientoFinanciero.PAGO,
          monto: '-45.00',
          registradoPor: ids[EMAIL_RECEPCION],
        },
      });

      const antes = await prisma.transaccionFinanciera.findMany({
        where: { pacienteId },
        select: { id: true, monto: true, citaId: true },
      });

      const respuesta = await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'APROBADA',
        fechaHoraInicio: franjaLibre(30),
      }).expect(200);

      const despues = await prisma.transaccionFinanciera.findMany({
        where: { pacienteId },
        select: { id: true, monto: true, citaId: true },
      });

      // Ni uno mas, ni uno menos.
      expect(despues).toHaveLength(antes.length);

      const conservado = despues.find((t) => t.id === asiento.id);
      expect(conservado).toBeDefined();
      expect(conservado?.monto.toString()).toBe('-45');
      // SIGUE APUNTANDO AL ORIGEN, que es lo que la cadena permite seguir.
      expect(conservado?.citaId).toBe(citaId);

      // Y no hay ningun asiento colgado de la cita nueva.
      const enLaNueva = await prisma.transaccionFinanciera.count({
        where: { citaId: respuesta.body.citaNuevaId as string },
      });
      expect(enLaNueva).toBe(0);
    });

    /*
      EL SALDO ES POR PACIENTE, no por cita, y esa es la razon estructural de que
      no haga falta asentar nada: el adelanto nunca sale de la cuenta del paciente.
      Se comprueba sumando, que es lo que hace la pantalla de caja.
    */
    it('el saldo del paciente no cambia', async () => {
      const { citaId, solicitudId } = await citaConSolicitud();

      await prisma.transaccionFinanciera.create({
        data: {
          pacienteId,
          citaId,
          tipoMovimiento: TipoMovimientoFinanciero.CARGO,
          monto: '150.00',
          registradoPor: ids[EMAIL_RECEPCION],
        },
      });
      await prisma.transaccionFinanciera.create({
        data: {
          pacienteId,
          citaId,
          tipoMovimiento: TipoMovimientoFinanciero.PAGO,
          monto: '-45.00',
          registradoPor: ids[EMAIL_RECEPCION],
        },
      });

      const saldoDe = async (): Promise<string> => {
        const suma = await prisma.transaccionFinanciera.aggregate({
          where: { pacienteId },
          _sum: { monto: true },
        });
        return (suma._sum.monto ?? 0).toString();
      };

      const saldoAntes = await saldoDe();

      await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'APROBADA',
        fechaHoraInicio: franjaLibre(31),
      }).expect(200);

      expect(await saldoDe()).toBe(saldoAntes);
    });

    /*
      LA CADENA NO SE PUEDE ROMPER: `transacciones_financieras.cita_id` es
      ON DELETE RESTRICT, asi que la cita de origen no se puede borrar mientras su
      asiento exista. Es lo que garantiza que el adelanto siempre sea localizable
      caminando `cita_origen_id` hacia atras.
    */
    it('la cita de origen no se puede borrar mientras tenga asiento', async () => {
      const { citaId, solicitudId } = await citaConSolicitud();

      await prisma.transaccionFinanciera.create({
        data: {
          pacienteId,
          citaId,
          tipoMovimiento: TipoMovimientoFinanciero.PAGO,
          monto: '-45.00',
          registradoPor: ids[EMAIL_RECEPCION],
        },
      });

      await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'APROBADA',
        fechaHoraInicio: franjaLibre(32),
      }).expect(200);

      await expect(
        prisma.cita.delete({ where: { id: citaId } }),
      ).rejects.toThrow();
    });
  });

  // =========================================================================
  describe('12. Rechazar', () => {
    it('cambia el estado y NO toca la cita', async () => {
      const { citaId, solicitudId } = await citaConSolicitud();
      const antes = await prisma.cita.findUnique({ where: { id: citaId } });

      const respuesta = await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'RECHAZADA',
        observacion: 'El odontologo no tiene huecos ese mes',
      }).expect(200);

      expect(respuesta.body.citaNuevaId).toBeNull();

      const despues = await prisma.cita.findUnique({ where: { id: citaId } });
      expect(despues?.estado).toBe(antes?.estado);
      expect(despues?.fechaHoraInicio).toEqual(antes?.fechaHoraInicio);
      expect(despues?.vecesReprogramada).toBe(antes?.vecesReprogramada);

      const solicitud = await prisma.solicitudReprogramacion.findUnique({
        where: { id: solicitudId },
      });
      expect(solicitud?.estado).toBe('RECHAZADA');
      expect(solicitud?.observacion).toBe(
        'El odontologo no tiene huecos ese mes',
      );
      expect(solicitud?.citaNuevaId).toBeNull();
    });

    it('la observacion es obligatoria: sin ella, 400', async () => {
      const { solicitudId } = await citaConSolicitud();

      await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'RECHAZADA',
      }).expect(400);
    });

    /*
      UNA CITA CERRADA SE PUEDE RECHAZAR. Si se le exigiera la politica, su tramite
      seria IRRESOLUBLE: se quedaria PENDIENTE para siempre ocupando el indice
      unico parcial, y el paciente no podria ni volver a solicitar sobre esa cita.
    */
    it('se puede rechazar el tramite de una cita ya cancelada', async () => {
      const { citaId, solicitudId } = await citaConSolicitud();

      await prisma.cita.update({
        where: { id: citaId },
        data: { estado: EstadoCita.CANCELADA },
      });

      await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'RECHAZADA',
        observacion: 'La cita ya se habia cancelado',
      }).expect(200);
    });

    /*
      TRAS RECHAZAR, EL PACIENTE PUEDE VOLVER A SOLICITAR. Es el motivo de que el
      indice unico sea PARCIAL: las resueltas no estorban.
    */
    it('tras el rechazo, el paciente puede solicitar de nuevo', async () => {
      const { citaId, solicitudId } = await citaConSolicitud();

      await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'RECHAZADA',
        observacion: 'Esa semana no',
      }).expect(200);

      await solicitar(sesionPaciente, citaId, {
        motivo: 'Lo intento con otra fecha',
      }).expect(201);
    });

    it('una decision que no esta en el enum responde 400', async () => {
      const { solicitudId } = await citaConSolicitud();

      await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'QUIZAS',
        observacion: 'x',
      }).expect(400);
    });

    it.each([
      ['el paciente', () => sesionPaciente],
      ['el odontologo', () => sesionOdontologo],
    ])('%s no puede resolver', async (_quien, obtener) => {
      const { solicitudId } = await citaConSolicitud();

      await resolverSolicitud(obtener(), solicitudId, {
        decision: 'RECHAZADA',
        observacion: 'deberia fallar',
      }).expect(403);

      const solicitud = await prisma.solicitudReprogramacion.findUnique({
        where: { id: solicitudId },
      });
      expect(solicitud?.estado).toBe('PENDIENTE');
    });

    it('un tramite ya resuelto responde 404', async () => {
      const { solicitudId } = await citaConSolicitud();

      await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'RECHAZADA',
        observacion: 'primera',
      }).expect(200);

      await resolverSolicitud(sesionRecepcion, solicitudId, {
        decision: 'RECHAZADA',
        observacion: 'segunda',
      }).expect(404);
    });

    it('un tramite inexistente responde 404', async () => {
      await resolverSolicitud(sesionRecepcion, UUID_INEXISTENTE, {
        decision: 'RECHAZADA',
        observacion: 'x',
      }).expect(404);
    });
  });

  // =========================================================================
  describe('13. Concurrencia', () => {
    /*
      ──────────────────────────────────────────────────────────────────────────
      DOS RECEPCIONISTAS APROBANDO EL MISMO TRAMITE A LA VEZ.

      Es la carrera real de esta mitad: dos personas con la bandeja abierta pulsan
      sobre la misma fila. Sin la guarda, la segunda aprobacion crearia una SEGUNDA
      cita nueva —dos franjas ocupadas por un mismo tramite— y sobrescribiria
      `cita_nueva_id`, dejando la primera huerfana y sin forma de localizarla.

      Lo que lo impide es el `estado = 'PENDIENTE'` en el WHERE del UPDATE, dentro
      de la transaccion: si afecta a cero filas, alguien se adelanto. Un `SELECT`
      previo no habria bastado.

      Se comprueba lo que de verdad importa: que exista UNA sola sucesora.
      ──────────────────────────────────────────────────────────────────────────
    */
    it('cinco aprobaciones simultaneas crean UNA sola cita', async () => {
      const { citaId, solicitudId } = await citaConSolicitud();
      const horas = [40, 41, 42, 43, 44].map((d) => franjaLibre(d));

      const respuestas = await Promise.all(
        horas.map((fechaHoraInicio) =>
          resolverSolicitud(sesionRecepcion, solicitudId, {
            decision: 'APROBADA',
            fechaHoraInicio,
          }),
        ),
      );

      const aceptadas = respuestas.filter((r) => r.status === 200);
      const rechazadas = respuestas.filter((r) => r.status !== 200);

      expect(aceptadas).toHaveLength(1);
      expect(rechazadas).toHaveLength(4);
      // NUNCA un 500: las cuatro perdedoras salen por la guarda de estado, que es
      // un conflicto previsto. Un 5xx aqui significaria que la carrera rompio algo.
      for (const r of rechazadas) {
        expect([404, 409]).toContain(r.status);
      }

      // UNA sola sucesora. Es la asercion central del bloque.
      const sucesoras = await prisma.cita.findMany({
        where: { citaOrigenId: citaId },
      });
      expect(sucesoras).toHaveLength(1);

      const solicitud = await prisma.solicitudReprogramacion.findUnique({
        where: { id: solicitudId },
      });
      expect(solicitud?.citaNuevaId).toBe(sucesoras[0].id);
    });

    it('dos recepcionistas, uno aprueba y otro rechaza: gana uno solo', async () => {
      const { citaId, solicitudId } = await citaConSolicitud();

      const [aprobar, rechazar] = await Promise.all([
        resolverSolicitud(sesionRecepcion, solicitudId, {
          decision: 'APROBADA',
          fechaHoraInicio: franjaLibre(50),
        }),
        resolverSolicitud(sesionAdmin, solicitudId, {
          decision: 'RECHAZADA',
          observacion: 'Carrera',
        }),
      ]);

      const exitos = [aprobar, rechazar].filter((r) => r.status === 200);
      expect(exitos).toHaveLength(1);

      const solicitud = await prisma.solicitudReprogramacion.findUnique({
        where: { id: solicitudId },
      });

      // El estado final es coherente con quien gano, y nunca PENDIENTE.
      expect(['APROBADA', 'RECHAZADA']).toContain(solicitud?.estado);
      const sucesoras = await prisma.cita.count({
        where: { citaOrigenId: citaId },
      });
      expect(sucesoras).toBe(solicitud?.estado === 'APROBADA' ? 1 : 0);
    });

    /*
      DOS TRAMITES DISTINTOS HACIA LA MISMA FRANJA. Aqui no hay guarda de estado
      que valga: las dos solicitudes son legitimas y las dos estan PENDIENTES. Lo
      unico que impide la doble ocupacion es el `EXCLUDE USING gist`, y se traduce
      en un 409 en vez de un 500.
    */
    it('dos tramites hacia la misma hora: solo uno la consigue', async () => {
      const a = await citaConSolicitud();
      const b = await citaConSolicitud();
      const mismaHora = franjaLibre(60);

      const [ra, rb] = await Promise.all([
        resolverSolicitud(sesionRecepcion, a.solicitudId, {
          decision: 'APROBADA',
          fechaHoraInicio: mismaHora,
        }),
        resolverSolicitud(sesionRecepcion, b.solicitudId, {
          decision: 'APROBADA',
          fechaHoraInicio: mismaHora,
        }),
      ]);

      const aceptadas = [ra, rb].filter((r) => r.status === 200);
      const conflictos = [ra, rb].filter((r) => r.status === 409);

      expect(aceptadas).toHaveLength(1);
      /*
        SE EXIGE UN 409 EXACTO, no «cualquier cosa que no sea 200», y esa
        exigencia es lo que destapo un defecto real.

        La primera version de esta prueba fallaba una ejecucion de cada dos: el
        perdedor salia con **500** por un `deadlock detected` (SQLSTATE 40P01), no
        con el 23P01 del EXCLUDE. La causa es la mecanica del indice GiST
        —inserta la entrada antes de buscar conflictos, asi que dos inserciones
        concurrentes en la misma franja se esperan mutuamente— y el adaptador solo
        traducia el 23P01.

        Se arreglo serializando las aprobaciones del mismo odontologo con
        `pg_advisory_xact_lock`, que convierte la espera mutua en una cola. Dejar
        la asercion laxa habria hecho pasar la prueba con el 500 dentro.
      */
      expect(conflictos).toHaveLength(1);

      /*
        NO SE PUEDE AFIRMAR NADA SOBRE EL MENSAJE, y el intento de hacerlo volvio a
        topar con la deuda transversal ya registrada: `AllExceptionsFilter`
        sustituye el texto de TODO 409 por «La operacion entra en conflicto con el
        estado actual del recurso». Asi que desde fuera no hay forma de distinguir
        `FranjaNuevaOcupadaError` de `ConflictoDeConcurrenciaEnAgendaError`.

        No importa para lo que esta prueba vigila: lo que habia que impedir era el
        **500**, y exigir un 409 exacto ya lo impide. Que sea uno u otro 409 es
        indistinguible para el cliente por decision del filtro, y las dos
        traducciones existen para que ninguna de las dos salga como 5xx.
      */

      // Y solo hay una cita en esa franja.
      const enEsaHora = await prisma.cita.count({
        where: {
          doctorId,
          fechaHoraInicio: new Date(mismaHora),
          estado: EstadoCita.AGENDADA,
        },
      });
      expect(enEsaHora).toBe(1);

      // El tramite perdedor sigue PENDIENTE: se puede reintentar con otra hora.
      const perdedor = conflictos[0] === ra ? a : b;
      const solicitud = await prisma.solicitudReprogramacion.findUnique({
        where: { id: perdedor.solicitudId },
      });
      expect(solicitud?.estado).toBe('PENDIENTE');
    });
  });

  // =========================================================================
  describe('12. Rutas del documento y el adelanto leido por la cadena', () => {
    const post = (sesion: Sesion, ruta: string, cuerpo: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post(ruta)
        .set(
          'Cookie',
          `${COOKIE_SESION}=${sesion.cookieSesion}; ${COOKIE_CSRF}=${sesion.csrf}`,
        )
        .set('x-csrf-token', sesion.csrf)
        .send(cuerpo);

    it('POST /citas/:id/reprogramar/solicitar es la misma solicitud', async () => {
      reloj.fijar(T0);
      const citaId = await crearCita({ inicio: new Date(T0.getTime() + 72 * HORA) });

      const res = await post(sesionPaciente, `/citas/${citaId}/reprogramar/solicitar`, {
        motivo: 'Cambio de turno en el trabajo',
      }).expect(201);

      expect(res.body).toMatchObject({ citaId, estado: 'PENDIENTE' });
    });

    it('el paciente no puede resolver por la ruta de la cita: 403', async () => {
      const { citaId } = await citaConSolicitud();

      await post(sesionPaciente, `/citas/${citaId}/reprogramar/resolver`, {
        decision: 'RECHAZADA',
        observacion: 'no',
      }).expect(403);
    });

    /*
      EL TRASLADO DEL ADELANTO, VISTO DESDE LA CITA NUEVA. El PAGO del 30% sigue
      asentado en la cita de ORIGEN (no se escribe nada al aprobar, seccion 11),
      y aun asi pedir los movimientos de la cita nueva lo devuelve: el listado
      por `citaId` recorre `cita_origen_id` hacia atras.
    */
    it('aprobar por POST /citas/:id/reprogramar/resolver y leer el adelanto desde la nueva', async () => {
      const { citaId } = await citaConSolicitud();
      const adelanto = await prisma.transaccionFinanciera.create({
        data: {
          pacienteId,
          citaId,
          tipoMovimiento: TipoMovimientoFinanciero.PAGO,
          monto: '-45.00',
          registradoPor: ids[EMAIL_RECEPCION],
        },
      });

      const res = await post(sesionRecepcion, `/citas/${citaId}/reprogramar/resolver`, {
        decision: 'APROBADA',
        fechaHoraInicio: franjaLibre(33),
      }).expect(200);

      const citaNuevaId = res.body.citaNuevaId as string;
      expect(citaNuevaId).toBeDefined();
      expect(res.body.solicitud).toMatchObject({ estado: 'APROBADA', citaNuevaId });

      const movimientos = await request(app.getHttpServer())
        .get(`/transacciones?citaId=${citaNuevaId}`)
        .set(
          'Cookie',
          `${COOKIE_SESION}=${sesionRecepcion.cookieSesion}; ${COOKIE_CSRF}=${sesionRecepcion.csrf}`,
        )
        .expect(200);

      const items = movimientos.body.items as { id: string; citaId: string; monto: string }[];
      expect(items.map((t) => t.id)).toContain(adelanto.id);
      // Sigue asentado en el ORIGEN: se lee por la cadena, no se copio.
      expect(items.find((t) => t.id === adelanto.id)?.citaId).toBe(citaId);
    });

    /*
      EL PORTAL VE EL ESTADO REAL DE SUS SOLICITUDES (GET /reprogramaciones/mias):
      antes solo recordaba lo enviado en esa pestana y lo perdia al recargar.
    */
    it('el paciente ve su solicitud PENDIENTE y luego RECHAZADA con la explicacion', async () => {
      const { citaId, solicitudId } = await citaConSolicitud();
      const mias = () =>
        request(app.getHttpServer())
          .get('/reprogramaciones/mias')
          .set(
            'Cookie',
            `${COOKIE_SESION}=${sesionPaciente.cookieSesion}; ${COOKIE_CSRF}=${sesionPaciente.csrf}`,
          )
          .expect(200);

      const antes = (await mias()).body as { id: string; estado: string }[];
      expect(antes.find((s) => s.id === solicitudId)).toMatchObject({
        citaId,
        estado: 'PENDIENTE',
      });

      await post(sesionRecepcion, `/citas/${citaId}/reprogramar/resolver`, {
        decision: 'RECHAZADA',
        observacion: 'El odontologo no atiende esa semana',
      }).expect(200);

      const despues = (await mias()).body as { id: string }[];
      expect(despues.find((s) => s.id === solicitudId)).toMatchObject({
        estado: 'RECHAZADA',
        observacion: 'El odontologo no atiende esa semana',
      });
    });

    it('otro paciente no ve solicitudes ajenas, y recepcion no usa esta ruta', async () => {
      const { solicitudId } = await citaConSolicitud();

      const ajenas = await request(app.getHttpServer())
        .get('/reprogramaciones/mias')
        .set(
          'Cookie',
          `${COOKIE_SESION}=${sesionPacienteB.cookieSesion}; ${COOKIE_CSRF}=${sesionPacienteB.csrf}`,
        )
        .expect(200);
      expect((ajenas.body as { id: string }[]).map((s) => s.id)).not.toContain(solicitudId);

      await request(app.getHttpServer())
        .get('/reprogramaciones/mias')
        .set(
          'Cookie',
          `${COOKIE_SESION}=${sesionRecepcion.cookieSesion}; ${COOKIE_CSRF}=${sesionRecepcion.csrf}`,
        )
        .expect(403);
    });

    it('una cita sin tramite pendiente responde 404 por la ruta de la cita', async () => {
      reloj.fijar(T0);
      const citaId = await crearCita({ inicio: new Date(T0.getTime() + 72 * HORA) });

      await post(sesionRecepcion, `/citas/${citaId}/reprogramar/resolver`, {
        decision: 'RECHAZADA',
        observacion: 'Sin hueco esa semana',
      }).expect(404);
    });
  });
});
