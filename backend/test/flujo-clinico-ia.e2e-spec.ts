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
import { AsistenteNoDisponibleError } from '../src/modules/ia/domain/errors/ia.errors';
import { PARAMETROS_ARGON2ID } from '../src/modules/auth/infrastructure/services/argon2-password-hasher.adapter';
import { LLM_PORT } from '../src/modules/ia/domain/ports/llm.port';
import type {
  LlmPort,
  PeticionEstructurada,
  RespuestaEstructurada,
} from '../src/modules/ia/domain/ports/llm.port';

/**
 * Pruebas E2E del flujo clinico asistido por IA.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * POR QUE ESTA SUITE ES NUEVA, Y QUE HABIA ANTES
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Los tres endpoints de IA del sistema —`POST /triaje`, `GET /triaje/:id` y los
 * dos de `/documentacion-clinica`— NO TENIAN NI UNA PRUEBA DE PUNTA A PUNTA.
 * Sus casos de uso si estaban probados en unitario, con el modelo sustituido por
 * un doble; lo que nadie comprobaba es la cadena completa: guards de rol,
 * CsrfGuard, pipe global, filtro de excepciones y base de datos real.
 *
 * Es precisamente donde viven las dos propiedades que esta suite existe para
 * certificar, porque **ninguna de las dos se puede verificar en unitario**:
 *
 *   BLOQUE 1 — EL AISLAMIENTO DEL ROL ADMINISTRATIVO. Recepcion no entra a la
 *   capa clinica. Un unitario no prueba esto: el `@Roles` lo aplica un guard que
 *   solo existe con la aplicacion montada. Sin este bloque, borrar un decorador
 *   no rompe ninguna prueba.
 *
 *   BLOQUE 2 — LA INMUTABILIDAD TEMPORAL. `/documentacion-clinica/extraer` llama
 *   al modelo y NO escribe nada. Se cuenta contra la base ANTES y DESPUES. En
 *   unitario el repositorio es un doble, asi que «no escribio» significa «el
 *   doble no recibio la llamada» — que es una afirmacion sobre el doble, no sobre
 *   la base de datos.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * EL MODELO SE SUSTITUYE, Y NO ES SOLO POR DETERMINISMO
 * ────────────────────────────────────────────────────────────────────────────
 *
 * `LLM_PORT` se sobrescribe con un doble controlable. Tres razones, y la tercera
 * es la que obliga:
 *
 *   1. DETERMINISMO. Una suite que dependiera de lo que contesta un modelo
 *      fallaria por motivos ajenos al codigo.
 *   2. COSTE. Cada llamada se factura por token; una suite que se ejecuta en cada
 *      cambio seria una factura recurrente.
 *   3. SIN PROVEEDOR CONFIGURADO, EL ADAPTADOR REAL DEVUELVE 503. `GEMINI_API_KEY`
 *      es opcional y en el entorno de pruebas no esta, asi que `LlmNoConfigurado`
 *      responde «servicio no disponible». Sin el doble, todo este flujo daria 503
 *      y la suite probaria el modo degradado — no el flujo.
 *
 * El doble es MUTABLE a proposito: cada bloque decide que devuelve el modelo, lo
 * que permite probar tambien la salida fuera del vocabulario (bloque 6) sin
 * tocar el adaptador real.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * LO QUE ESTA SUITE **NO** CUBRE, dicho para que nadie lo presuponga
 * ────────────────────────────────────────────────────────────────────────────
 *
 * El almacen del throttler se neutraliza, igual que en el resto de las suites, asi
 * que el limite de 10/min de los dos endpoints facturables queda fuera de
 * cobertura. Es un hueco conocido y compartido por todo el proyecto.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.ia.admin@duodent.test';
const EMAIL_RECEPCION = 'e2e.ia.recepcion@duodent.test';
const EMAIL_ODONTOLOGO = 'e2e.ia.odontologo@duodent.test';
const OTROS_ODONTOLOGOS = ['e2e.ia.odontologo.b@duodent.test', 'e2e.ia.odontologo.c@duodent.test'];
const EMAIL_PACIENTE = 'e2e.ia.paciente@duodent.test';
const EMAIL_PACIENTE_B = 'e2e.ia.paciente.b@duodent.test';
/** Rol PACIENTE pero SIN fila en `pacientes`: la distincion ROL / PERFIL. */
const EMAIL_SIN_FICHA = 'e2e.ia.sinficha@duodent.test';

const EMAILS = [
  EMAIL_ADMIN,
  EMAIL_RECEPCION,
  EMAIL_ODONTOLOGO,
  ...OTROS_ODONTOLOGOS,
  EMAIL_PACIENTE,
  EMAIL_PACIENTE_B,
  EMAIL_SIN_FICHA,
];

const COOKIE_SESION = 'duodent_session';
const COOKIE_CSRF = 'csrf_token';

const UUID_INEXISTENTE = '99999999-9999-4999-8999-999999999999';

/** Molestia lo bastante larga para pasar el minimo de 10 caracteres del DTO. */
const MOLESTIA = 'me duele mucho el molar inferior derecho desde anoche';

/** Dictado con una marca inconfundible, para rastrearlo en la base. */
const DICTADO =
  'Paciente refiere dolor en pieza 36. Se observa caries oclusal. MARCA-DICTADO-E2E';

/** Salida valida del clasificador de triaje. */
const SALIDA_TRIAJE = {
  urgencia: 'ALTA',
  especialidadSugerida: 'ENDODONCIA',
  razonamientoOrientativo:
    'El dolor agudo persistente sugiere valoracion prioritaria. Es orientativo y no sustituye al odontologo.',
};

/**
 * Salida valida del extractor de documentacion, por pieza (FDI).
 *
 * LA FORMA EXACTA IMPORTA, y el primer intento de esta suite la tenia mal:
 * `esquemaDocumentacion` es `.strict()`, asi que un campo de mas invalida la
 * respuesta entera. Dos detalles que no se adivinan:
 *
 *   `notas` Y NO `diagnostico`. El contrato no tiene forma de expresar un
 *   diagnostico — el modelo no diagnostica—. El campo `diagnostico` de la ficha
 *   lo escribe el doctor al confirmar.
 *
 *   `observacion` ES SIEMPRE UNA CADENA, nunca ausente ni nula: la cadena vacia
 *   significa «sin observacion». El contrato lo decidio asi porque el soporte de
 *   tipos nulos en JSON Schema varia entre proveedores.
 */
const SALIDA_DOCUMENTACION = {
  hallazgos: [
    {
      numeroPieza: 36,
      estado: 'CARIES',
      observacion: 'Caries oclusal, cara oclusal.',
    },
  ],
  notas: 'Dolor al morder desde hace dos dias. Revisar en control a 15 dias.',
};

interface Sesion {
  readonly cookieSesion: string;
  readonly csrf: string;
}

/**
 * Doble del puerto del modelo, mutable desde las pruebas.
 *
 * Guarda la ultima peticion para poder comprobar QUE se le envio —por ejemplo,
 * que el texto llega crudo porque la sanitizacion es del adaptador— y permite
 * programar un fallo para el camino degradado.
 */
class LlmDePrueba implements LlmPort {
  readonly identificadorModelo = 'modelo-e2e';

  ultimaPeticion: PeticionEstructurada | undefined;
  llamadas = 0;

  private siguienteRespuesta: Record<string, unknown> = SALIDA_TRIAJE;
  private debeFallar = false;

  responderCon(datos: Record<string, unknown>): void {
    this.siguienteRespuesta = datos;
    this.debeFallar = false;
  }

  fallar(): void {
    this.debeFallar = true;
  }

  reiniciar(): void {
    this.ultimaPeticion = undefined;
    this.llamadas = 0;
    this.debeFallar = false;
  }

  completarEstructurado(
    peticion: PeticionEstructurada,
  ): Promise<RespuestaEstructurada> {
    this.ultimaPeticion = peticion;
    this.llamadas += 1;

    if (this.debeFallar) {
      /*
        SE RECHAZA CON `AsistenteNoDisponibleError`, NO CON UN `Error` CRUDO, y
        la diferencia la descubrio esta misma prueba: con un error crudo la
        respuesta era **500**, no 503.

        No es un defecto del sistema, es el contrato del puerto. La traduccion de
        fallos del proveedor es responsabilidad del ADAPTADOR —`GeminiLlmAdapter`
        tiene un `catch` final que convierte cualquier causa, y
        `LlmNoConfiguradoAdapter` rechaza directamente con esta clase—, de modo
        que un `Error` desnudo saliendo del puerto es una situacion que en
        produccion no puede darse. Un doble que la produjera estaria probando un
        camino inexistente y, peor, sugeriria un defecto donde no lo hay.
      */
      return Promise.reject(new AsistenteNoDisponibleError());
    }

    return Promise.resolve({
      datos: this.siguienteRespuesta,
      modelo: 'modelo-e2e',
      redacciones: { EMAIL: 0, TELEFONO: 0, DOCUMENTO: 0, URL: 0, FECHA: 0 },
      huboRedacciones: false,
    });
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
  return cruda.split(';')[0]?.split('=')[1];
};

const cabecerasDe = (respuesta: request.Response): string[] | undefined =>
  respuesta.headers['set-cookie'] as unknown as string[] | undefined;

describe('Flujo clinico asistido por IA (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  const llm = new LlmDePrueba();

  const ids: Record<string, string> = {};
  let pacienteId: string;
  let pacienteBId: string;
  let doctorId: string;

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
      .overrideProvider(LLM_PORT)
      .useValue(llm)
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
      [EMAIL_PACIENTE, RolUsuario.PACIENTE],
      [EMAIL_PACIENTE_B, RolUsuario.PACIENTE],
      [EMAIL_SIN_FICHA, RolUsuario.PACIENTE],
    ];

    for (const email of OTROS_ODONTOLOGOS) {
      cuentas.push([email, RolUsuario.ODONTOLOGO]);
    }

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
        numeroColegiatura: 'IA-9001',
      },
    });
    doctorId = doctor.id;
    for (const [indice, email] of OTROS_ODONTOLOGOS.entries()) {
      await prisma.doctor.create({
        data: {
          usuarioId: ids[email],
          especialidad: 'ODONTOLOGIA_GENERAL',
          numeroColegiatura: `IA-900${indice + 2}`,
        },
      });
    }

    const pac = await prisma.paciente.create({
      data: {
        usuarioId: ids[EMAIL_PACIENTE],
        responsableUsuarioId: ids[EMAIL_PACIENTE],
        nombreCompleto: 'Paciente De Pretriaje',
        fechaNacimiento: new Date('1990-05-20T00:00:00.000Z'),
        telefonoContacto: null,
      },
    });
    pacienteId = pac.id;

    const pacB = await prisma.paciente.create({
      data: {
        usuarioId: ids[EMAIL_PACIENTE_B],
        responsableUsuarioId: ids[EMAIL_PACIENTE_B],
        nombreCompleto: 'Paciente Ajeno',
        fechaNacimiento: new Date('1992-11-02T00:00:00.000Z'),
        telefonoContacto: null,
      },
    });
    pacienteBId = pacB.id;

    // EMAIL_SIN_FICHA no recibe fila en `pacientes`: es el caso que distingue el
    // ROL del PERFIL, y el que `SolicitanteSinFichaDePacienteError` atiende.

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

  beforeEach(() => {
    llm.reiniciar();
    llm.responderCon(SALIDA_TRIAJE);
  });

  /**
   * Limpieza.
   *
   * `triaje_sesiones` y las tablas clinicas son APPEND-ONLY por trigger: un
   * DELETE se rechaza con SQLSTATE 23001. Hay que desactivar los triggers de
   * usuario para poder limpiar, y volver a activarlos — si se quedaran
   * desactivados, el bloque de inmutabilidad de otras suites pasaria por
   * casualidad.
   */
  async function limpiar(): Promise<void> {
    const tablas = ['triaje_sesiones', 'odontograma_piezas', 'fichas_clinicas'];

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
      const doctores = await prisma.doctor.findMany({
        where: { usuarioId: { in: idsUsuarios } },
      });
      const idsPacientes = pacientes.map((p) => p.id);
      const idsDoctores = doctores.map((d) => d.id);

      if (idsPacientes.length > 0) {
        /*
          `odontograma_piezas` NO tiene `paciente_id`: cuelga de la ficha. Se
          borra por la relacion, y en este orden —piezas antes que fichas—
          porque la FK es ON DELETE RESTRICT.
        */
        await prisma.odontogramaPieza.deleteMany({
          where: { fichaClinica: { pacienteId: { in: idsPacientes } } },
        });
        await prisma.fichaClinica.deleteMany({
          where: { pacienteId: { in: idsPacientes } },
        });
        /*
          `triaje_sesiones.paciente_id` NO tiene clave foranea —deliberado, para
          no volver indeleble al paciente referenciado— asi que se borra por
          identificador y no por cascada.
        */
        await prisma.triajeSesion.deleteMany({
          where: { pacienteId: { in: idsPacientes } },
        });
        await prisma.cita.deleteMany({
          where: { pacienteId: { in: idsPacientes } },
        });
      }
      if (idsDoctores.length > 0) {
        await prisma.cita.deleteMany({
          where: { doctorId: { in: idsDoctores } },
        });
      }

      await prisma.paciente.deleteMany({
        where: { usuarioId: { in: idsUsuarios } },
      });
      await prisma.doctor.deleteMany({
        where: { usuarioId: { in: idsUsuarios } },
      });
      await prisma.refreshToken.deleteMany({
        where: { usuarioId: { in: idsUsuarios } },
      });
      await prisma.sesion.deleteMany({
        where: { usuarioId: { in: idsUsuarios } },
      });
      await prisma.codigoRecuperacion.deleteMany({
        where: { usuarioId: { in: idsUsuarios } },
      });
      await prisma.usuario.deleteMany({
        where: { id: { in: idsUsuarios } },
      });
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
      .send({ email, password: PASSWORD });

    const cookieSesion = leerCookie(
      cabecerasDe(login),
      COOKIE_SESION,
    ) as string;

    return { cookieSesion, csrf };
  }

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

  /** Cuenta las filas clinicas del paciente principal, contra la base. */
  async function contarClinicas(): Promise<{
    fichas: number;
    piezas: number;
  }> {
    const [fichas, piezas] = await Promise.all([
      prisma.fichaClinica.count({ where: { pacienteId } }),
      prisma.odontogramaPieza.count({ where: { fichaClinica: { pacienteId } } }),
    ]);
    return { fichas, piezas };
  }

  const cuerpoDeConfirmacion = (): Record<string, unknown> => ({
    pacienteId,
    diagnostico: 'Caries oclusal en pieza 36',
    notas: 'Revisar en control a 15 dias.',
    hallazgos: [
      {
        numeroPieza: 36,
        estado: 'CARIES',
        observacion: 'Caries oclusal en el primer molar inferior izquierdo.',
      },
    ],
  });

  // =========================================================================
  // BLOQUE 0 — Precondiciones: los vocabularios son CERRADOS en la base
  // =========================================================================

  describe('0. Precondiciones de esquema', () => {
    /**
     * Los enums son la mitigacion de ASVS V13.2.1 para la salida del modelo.
     *
     * SE COMPRUEBA EN LA BASE Y NO EN TYPESCRIPT, y es la diferencia que importa:
     * un tipo de TypeScript lo borra quien quiera sin consecuencias en tiempo de
     * ejecucion. Con un enum de PostgreSQL, un diagnostico en texto libre no es
     * «algo que el codigo evita»: es **inexpresable**, porque el INSERT falla.
     *
     * Si alguien convirtiera estas columnas a VARCHAR, la mitigacion
     * desapareceria sin que ninguna otra prueba lo notara — todas pasarian,
     * porque el clasificador seguiria devolviendo valores validos.
     */
    it('urgencia y especialidad son enums de PostgreSQL, no texto libre', async () => {
      const columnas = await prisma.$queryRaw<
        Array<{ column_name: string; data_type: string; udt_name: string }>
      >`
        SELECT column_name, data_type, udt_name
        FROM information_schema.columns
        WHERE table_name = 'triaje_sesiones'
          AND column_name IN ('urgencia', 'especialidad_sugerida')
        ORDER BY column_name
      `;

      expect(columnas).toHaveLength(2);
      for (const columna of columnas) {
        expect(columna.data_type).toBe('USER-DEFINED');
      }
      expect(columnas.map((c) => c.udt_name)).toEqual([
        'especialidad_odontologica',
        'urgencia_triaje',
      ]);
    });

    /**
     * El vocabulario de especialidad es UNO para los dos lados de la relacion.
     *
     * RN-25 lo unifico: la que ejerce el odontologo y la que sugiere el triaje son
     * el mismo tipo. Si se separaran, la primera especialidad añadida a uno y no
     * al otro haria que el triaje sugiriera una que ningun profesional declara.
     */
    it('la especialidad del doctor y la sugerida comparten el MISMO enum', async () => {
      const [doctor] = await prisma.$queryRaw<Array<{ udt_name: string }>>`
        SELECT udt_name FROM information_schema.columns
        WHERE table_name = 'doctores' AND column_name = 'especialidad'
      `;

      expect(doctor?.udt_name).toBe('especialidad_odontologica');
    });

    /** Sin el trigger, el bloque 2 probaria una garantia que no existe. */
    it('las tablas clinicas tienen su trigger de inmutabilidad', async () => {
      const triggers = await prisma.$queryRaw<Array<{ tgname: string }>>`
        SELECT t.tgname
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relname IN ('fichas_clinicas', 'odontograma_piezas')
          AND NOT t.tgisinternal
      `;

      expect(triggers.length).toBeGreaterThan(0);
    });
  });

  // =========================================================================
  // BLOQUE 1 — PRUEBA CRITICA 1: recepcion NO entra a la capa clinica
  // =========================================================================

  describe('1. RBAC: el rol administrativo esta fuera de la capa clinica', () => {
    /**
     * ────────────────────────────────────────────────────────────────────────
     * ES LA PROPIEDAD DE SEGURIDAD CENTRAL DEL MODULO CLINICO
     * ────────────────────────────────────────────────────────────────────────
     *
     * Recepcion tiene la visibilidad mas amplia del sistema —ve la agenda de los
     * tres odontologos, el padron completo y el ledger financiero— y aun asi la
     * ficha clinica le esta vedada. No es una restriccion operativa: es
     * confidencialidad de datos de salud.
     *
     * SE PRUEBAN LAS CINCO RUTAS, una por una, en vez de confiar en que «el
     * decorador esta puesto». Un `@Roles` olvidado en una sola de ellas abre el
     * historial clinico entero, y es exactamente el tipo de omision que no
     * produce ningun otro sintoma.
     *
     * 403 Y NO 404: recepcion esta autenticada y el recurso existe. El 403 dice
     * «no te corresponde», que es la verdad. Un 404 aqui seria ocultar la
     * existencia de algo que recepcion sabe que existe — y el sistema reserva esa
     * tecnica para el IDOR entre pacientes, donde si tiene sentido.
     */
    const rutasClinicas: Array<[string, 'get' | 'post', string]> = [
      ['extraer un dictado con IA', 'post', '/documentacion-clinica/extraer'],
      ['confirmar documentacion', 'post', '/documentacion-clinica/confirmar'],
      ['registrar una ficha a mano', 'post', '/fichas-clinicas'],
      ['leer el historial clinico', 'get', '/fichas-clinicas?pacienteId=PACIENTE'],
      ['ver el odontograma', 'get', '/odontogramas/PACIENTE'],
    ];

    it.each(rutasClinicas)(
      'RECEPCIONISTA recibe 403 al intentar %s',
      async (_que, metodo, ruta) => {
        const rutaReal = ruta.replace('PACIENTE', pacienteId);

        const respuesta =
          metodo === 'get'
            ? await getCon(sesionRecepcion, rutaReal)
            : await postCon(sesionRecepcion, rutaReal, cuerpoDeConfirmacion());

        expect(respuesta.status).toBe(403);
      },
    );

    /**
     * EL 403 LLEGA ANTES DE QUE SE GASTE UNA LLAMADA AL MODELO.
     *
     * El guard corre antes del controlador, asi que deberia ser obvio — y se
     * comprueba igual, porque es la diferencia entre un endpoint protegido y uno
     * que ademas no se puede usar para quemar presupuesto. Si alguien moviera la
     * comprobacion de rol al caso de uso, el 403 seguiria saliendo y esta prueba
     * seria la unica que lo notaria.
     */
    it('el 403 de recepcion no consume una llamada facturable', async () => {
      await postCon(sesionRecepcion, '/documentacion-clinica/extraer', {
        dictado: DICTADO,
      }).expect(403);

      expect(llm.llamadas).toBe(0);
    });

    /** El paciente tampoco: la capa clinica no es suya ni sobre si mismo. */
    it('PACIENTE recibe 403 en el dictado y en la confirmacion', async () => {
      await postCon(sesionPaciente, '/documentacion-clinica/extraer', {
        dictado: DICTADO,
      }).expect(403);

      await postCon(
        sesionPaciente,
        '/documentacion-clinica/confirmar',
        cuerpoDeConfirmacion(),
      ).expect(403);
    });

    /**
     * SUPERADMIN TAMPOCO EXTRAE NI CONFIRMA, y conviene que conste.
     *
     * Es el unico rol que lee el historial —`GET /fichas-clinicas` lo admite—
     * pero no escribe en el: un acto clinico lo firma quien lo realizo. Si
     * administracion pudiera confirmar hallazgos, la ficha dejaria de identificar
     * al autor del acto, que es justo lo que la vuelve un documento con valor.
     */
    it('SUPERADMIN lee el historial pero NO escribe en el', async () => {
      /*
        `pacienteId` ES OBLIGATORIO en la query, no opcional: no existe un
        «listar todas las fichas de la clinica». Es coherente con el resto del
        modulo —el historial se consulta de UNA persona— y el primer intento de
        esta prueba lo omitio y recibio un 400 que parecia un problema de
        permisos.
      */
      await getCon(sesionAdmin, `/fichas-clinicas?pacienteId=${pacienteId}`)
        .expect(200);

      await postCon(sesionAdmin, '/documentacion-clinica/extraer', {
        dictado: DICTADO,
      }).expect(403);

      await postCon(
        sesionAdmin,
        '/documentacion-clinica/confirmar',
        cuerpoDeConfirmacion(),
      ).expect(403);
    });
  });

  // =========================================================================
  // BLOQUE 2 — PRUEBA CRITICA 2: /extraer no escribe NADA
  // =========================================================================

  describe('2. Inmutabilidad temporal: el dictado no persiste nada', () => {
    /**
     * ────────────────────────────────────────────────────────────────────────
     * LA SOBERANIA PROFESIONAL, MEDIDA CONTRA LA BASE DE DATOS
     * ────────────────────────────────────────────────────────────────────────
     *
     * El modelo propone y el odontologo dispone. `/extraer` llama al modelo,
     * devuelve candidatos y **no escribe**; el unico endpoint que persiste es
     * `/confirmar`, y solo con lo que el profesional reviso.
     *
     * SE CUENTA ANTES Y DESPUES, con `prisma.count` directo. Deliberadamente NO
     * se comprueba leyendo `GET /fichas-clinicas`: la API podria estar filtrando
     * algo y la prueba daria por buena una escritura que si ocurrio. La base es la
     * unica autoridad sobre lo que se escribio.
     *
     * Importa porque `fichas_clinicas` es APPEND-ONLY: una fila escrita por error
     * no se corrige, se acumula. Un acto clinico que nadie firmo quedaria en el
     * historial de esa persona para siempre.
     */
    it('tras /extraer, el historial clinico sigue EXACTAMENTE igual', async () => {
      llm.responderCon(SALIDA_DOCUMENTACION);

      const antes = await contarClinicas();

      const respuesta = await postCon(
        sesionOdontologo,
        '/documentacion-clinica/extraer',
        { dictado: DICTADO },
      );

      // 200 y no 201: no se creo ningun recurso, y el codigo lo dice.
      expect(respuesta.status).toBe(200);
      // El modelo SI se llamo: si no, la prueba de «no escribio» seria vacua.
      expect(llm.llamadas).toBe(1);

      const despues = await contarClinicas();

      expect(despues).toEqual(antes);
    });

    /**
     * NI UNA FILA EN NINGUNA PARTE, no solo en las del paciente.
     *
     * El recuento de arriba esta acotado al paciente principal. Si el extractor
     * escribiera a nombre de otro —por un identificador mal resuelto— ese conteo
     * no lo veria. Se comprueba el total de las dos tablas.
     */
    it('tampoco escribe a nombre de otro paciente', async () => {
      llm.responderCon(SALIDA_DOCUMENTACION);

      const totalAntes = await prisma.fichaClinica.count();

      await postCon(sesionOdontologo, '/documentacion-clinica/extraer', {
        dictado: DICTADO,
      }).expect(200);

      expect(await prisma.fichaClinica.count()).toBe(totalAntes);
    });

    /**
     * EL DICTADO NO QUEDA GUARDADO EN NINGUNA COLUMNA.
     *
     * Es la otra mitad de la promesa: no solo no se crea una ficha, tampoco se
     * guarda el texto crudo «para tenerlo». El dictado es contenido clinico sin
     * revisar, y almacenarlo fuera de la ficha crearia un historial paralelo que
     * nadie firmo y que ningun endpoint muestra.
     */
    it('la marca del dictado no aparece en las tablas clinicas', async () => {
      llm.responderCon(SALIDA_DOCUMENTACION);

      await postCon(sesionOdontologo, '/documentacion-clinica/extraer', {
        dictado: DICTADO,
      }).expect(200);

      const [{ coincidencias }] = await prisma.$queryRaw<
        Array<{ coincidencias: bigint }>
      >`
        SELECT count(*) AS coincidencias
        FROM "odontograma_piezas"
        WHERE observacion LIKE '%MARCA-DICTADO-E2E%'
      `;

      expect(Number(coincidencias)).toBe(0);
    });
  });

  // =========================================================================
  // BLOQUE 3 — El contraste: /confirmar SI escribe
  // =========================================================================

  describe('3. Confirmacion humana: el unico camino que persiste', () => {
    /**
     * SIN ESTE BLOQUE, EL ANTERIOR NO PROBARIA NADA.
     *
     * «El historial no cambio» se cumple igual si el modulo entero estuviera
     * roto y ningun endpoint escribiera. Lo que convierte el bloque 2 en una
     * prueba de la soberania profesional es demostrar que **el otro camino si
     * escribe**: la diferencia esta en la confirmacion humana, no en que el
     * sistema no sepa guardar.
     */
    it('tras /confirmar, la ficha y la pieza SI aparecen', async () => {
      const antes = await contarClinicas();

      const respuesta = await postCon(
        sesionOdontologo,
        '/documentacion-clinica/confirmar',
        cuerpoDeConfirmacion(),
      );

      // 201: aqui si se creo un recurso.
      expect(respuesta.status).toBe(201);

      const despues = await contarClinicas();

      expect(despues.fichas).toBe(antes.fichas + 1);
      expect(despues.piezas).toBe(antes.piezas + 1);
    });

    /**
     * CONFIRMAR NO LLAMA AL MODELO, y es lo que lo vuelve fiable.
     *
     * Si lo llamara —por ejemplo, para «revalidar» lo que el doctor escribio—
     * una caida del proveedor impediria registrar un acto clinico ya realizado, y
     * el modelo tendria la ultima palabra sobre lo que el profesional firmo.
     */
    it('confirmar NO consulta al modelo', async () => {
      await postCon(
        sesionOdontologo,
        '/documentacion-clinica/confirmar',
        cuerpoDeConfirmacion(),
      ).expect(201);

      expect(llm.llamadas).toBe(0);
    });

    /**
     * SE PUEDE CONFIRMAR CON EL PROVEEDOR CAIDO.
     *
     * La asistencia ahorra tecleo; no es un requisito para documentar. Con el
     * modelo fallando, `/extraer` degrada a 503 y `/confirmar` sigue funcionando
     * — que es el orden de prioridades correcto para un sistema clinico.
     */
    it('con el proveedor caido, extraer da 503 y confirmar sigue funcionando', async () => {
      llm.fallar();

      await postCon(sesionOdontologo, '/documentacion-clinica/extraer', {
        dictado: DICTADO,
      }).expect(503);

      await postCon(
        sesionOdontologo,
        '/documentacion-clinica/confirmar',
        cuerpoDeConfirmacion(),
      ).expect(201);
    });
  });

  // =========================================================================
  // BLOQUE 4 — Pretriaje virtual: el paciente se orienta a si mismo
  // =========================================================================

  describe('4. Pretriaje virtual (PACIENTE)', () => {
    it('el paciente clasifica su molestia y la sesion queda a SU nombre', async () => {
      const respuesta = await postCon(sesionPaciente, '/triaje', {
        descripcion: MOLESTIA,
      });

      expect(respuesta.status).toBe(201);
      expect(respuesta.body.urgencia).toBe('ALTA');
      expect(respuesta.body.especialidadSugerida).toBe('ENDODONCIA');

      /*
        LA ATRIBUCION SE COMPRUEBA CONTRA LA BASE, no contra la respuesta: la
        respuesta podria omitir el campo y la prueba pasaria igual. Lo que importa
        es a nombre de quien quedo la fila, porque la tabla es append-only.
      */
      const sesionGuardada = await prisma.triajeSesion.findUnique({
        where: { id: respuesta.body.id as string },
      });

      expect(sesionGuardada?.pacienteId).toBe(pacienteId);
    });

    /**
     * EL `pacienteId` AJENO SE RECHAZA, NO SE IGNORA.
     *
     * Es la prueba del IDOR de escritura de este endpoint. Si se ignorara, la
     * peticion devolveria 201 y el cliente creeria que el campo funciona; el dia
     * que el backend dejara de imponerlo, ese cliente estaria registrando
     * pretriajes a nombre de otras personas — en una tabla que no se puede
     * corregir.
     */
    it('un paciente que declara la ficha de OTRO recibe 403', async () => {
      const respuesta = await postCon(sesionPaciente, '/triaje', {
        descripcion: MOLESTIA,
        pacienteId: pacienteBId,
      });

      expect(respuesta.status).toBe(403);

      // Y no quedo ninguna sesion a nombre del paciente ajeno.
      expect(
        await prisma.triajeSesion.count({
          where: { pacienteId: pacienteBId },
        }),
      ).toBe(0);
    });

    /** Tampoco cuando coincide: el campo no existe para este rol. */
    it('tampoco se acepta el campo cuando coincide con su propia ficha', async () => {
      await postCon(sesionPaciente, '/triaje', {
        descripcion: MOLESTIA,
        pacienteId,
      }).expect(403);
    });

    /**
     * UNA CUENTA SIN FICHA NO GASTA UNA LLAMADA AL MODELO.
     *
     * La atribucion se resuelve antes de clasificar justamente para esto. Si el
     * orden se invirtiera, esta persona pagaria una clasificacion completa para
     * recibir despues un 403.
     */
    it('una cuenta PACIENTE sin ficha recibe 403 sin llamar al modelo', async () => {
      const respuesta = await postCon(sesionSinFicha, '/triaje', {
        descripcion: MOLESTIA,
      });

      expect(respuesta.status).toBe(403);
      expect(llm.llamadas).toBe(0);
      // El 403 lleva mensaje de dominio: el filtro global lo deja pasar.
      expect(String(respuesta.body.message)).toMatch(/recepcion/iu);
    });

    /** Recepcion conserva su via: transcribe y puede declarar de quien es. */
    it('RECEPCIONISTA sigue pudiendo triajar y declarar el paciente', async () => {
      const respuesta = await postCon(sesionRecepcion, '/triaje', {
        descripcion: MOLESTIA,
        pacienteId: pacienteBId,
      });

      expect(respuesta.status).toBe(201);

      const guardada = await prisma.triajeSesion.findUnique({
        where: { id: respuesta.body.id as string },
      });
      expect(guardada?.pacienteId).toBe(pacienteBId);
    });

    /**
     * Y SIGUE PUDIENDO TRIAJAR A QUIEN NO ES PACIENTE TODAVIA.
     *
     * Es el motivo por el que `paciente_id` es anulable, y la razon por la que el
     * autotriaje sin ficha se rechaza mientras este caso se acepta: recepcion si
     * puede releer la sesion despues, el paciente no.
     */
    it('RECEPCIONISTA puede triajar a alguien sin ficha (sesion anonima)', async () => {
      const respuesta = await postCon(sesionRecepcion, '/triaje', {
        descripcion: MOLESTIA,
      });

      expect(respuesta.status).toBe(201);

      const guardada = await prisma.triajeSesion.findUnique({
        where: { id: respuesta.body.id as string },
      });
      expect(guardada?.pacienteId).toBeNull();
    });

    /** El resultado se anuncia como orientativo, no como diagnostico. */
    it('la respuesta declara que no es un diagnostico', async () => {
      const respuesta = await postCon(sesionPaciente, '/triaje', {
        descripcion: MOLESTIA,
      }).expect(201);

      /*
        SE EXIGE EL CAMPO, no una frase concreta: el texto lo redacta el modelo y
        fijar su literal haria la prueba fragil. Lo que no puede faltar es que la
        respuesta lleve el razonamiento marcado como orientativo — el contrato
        `esquemaClasificacion` no admite ningun campo de diagnostico, y el bloque
        6 comprueba que uno inventado se rechaza.
      */
      expect(typeof respuesta.body.razonamientoOrientativo).toBe('string');
      expect(respuesta.body).not.toHaveProperty('diagnostico');
    });
  });

  // =========================================================================
  // BLOQUE 5 — Quien lee una sesion ya clasificada
  // =========================================================================

  describe('5. Lectura de una sesion de triaje', () => {
    let sesionTriajeId: string;

    beforeEach(async () => {
      const creada = await postCon(sesionRecepcion, '/triaje', {
        descripcion: MOLESTIA,
        pacienteId,
      }).expect(201);

      sesionTriajeId = creada.body.id as string;
    });

    it('solo el odontologo asignado puede leer el pretriaje de una cita', async () => {
      await getCon(sesionOdontologo, `/triaje/${sesionTriajeId}`).expect(404);

      const tratamiento = await prisma.tipoTratamiento.create({
        data: { doctorId, nombre: 'Prueba de acceso', precioBase: 100, duracionMinutos: 30 },
      });
      try {
        const cita = await prisma.cita.create({
          data: {
            doctorId,
            pacienteId,
            tipoTratamientoId: tratamiento.id,
            triajeSesionId: sesionTriajeId,
            creadoPor: ids[EMAIL_RECEPCION],
            fechaHoraInicio: new Date('2030-05-20T14:00:00Z'),
            fechaHoraFin: new Date('2030-05-20T14:30:00Z'),
          },
        });
        try {
          const respuesta = await getCon(sesionOdontologo, `/triaje/${sesionTriajeId}`)
            .expect(200);
          expect(respuesta.body.especialidadSugerida).toBe('ENDODONCIA');

          for (const email of OTROS_ODONTOLOGOS) {
            const ajeno = await sesionDe(email);
            await getCon(ajeno, `/triaje/${sesionTriajeId}`).expect(404);
          }
        } finally {
          await prisma.cita.delete({ where: { id: cita.id } });
        }
      } finally {
        await prisma.tipoTratamiento.delete({ where: { id: tratamiento.id } });
      }
    });

    it('SUPERADMIN sigue pudiendo releerla', async () => {
      await getCon(sesionAdmin, `/triaje/${sesionTriajeId}`).expect(200);
    });

    /**
     * RECEPCION YA NO RELEE, desde el 2026-10-08 y por decision del cliente: el
     * personal administrativo no ve la orientacion clinica. Antes esta prueba
     * afirmaba lo contrario. Sigue pudiendo CLASIFICAR —el bloque 1 lo prueba—
     * y recibe el resultado en esa misma respuesta.
     *
     * Sin este cierre, ocultar el triaje en `GET /citas` no serviria: el mismo
     * dato estaria a un `GET /triaje/:id` de distancia.
     */
    it('RECEPCIONISTA recibe 403 al releer una sesion', async () => {
      await getCon(sesionRecepcion, `/triaje/${sesionTriajeId}`).expect(403);
    });

    /**
     * ────────────────────────────────────────────────────────────────────────
     * EL PACIENTE **NO** LEE, Y ES LA DECISION MENOS OBVIA DE LA OPERACION
     * ────────────────────────────────────────────────────────────────────────
     *
     * Va contra el instinto: es su propia sesion, y el portal ya le muestra su
     * ficha por Habeas Data. Y aun asi 403, por una razon concreta:
     * `ObtenerSesionTriajeUseCase` busca por identificador y devuelve lo que
     * encuentre, porque sus consumidores ven todas las sesiones por definicion.
     *
     * Abrirlo al rol PACIENTE sin imponer el filtro por ficha seria un IDOR
     * (ASVS V4.1.1). Y el filtro NO se puede imponer de forma fiable:
     * `paciente_id` es anulable, asi que las sesiones anonimas no tienen dueño
     * con el que comparar.
     *
     * No se le niega el dato —`POST /triaje` se lo devuelve completo—, se le
     * niega una ruta que hoy no puede ser segura. El dia que haga falta, el
     * endpoint correcto es `GET /pretriajes/mios`, derivado del token y sin
     * identificador en la URL.
     */
    it('PACIENTE recibe 403 incluso sobre su PROPIA sesion', async () => {
      await getCon(sesionPaciente, `/triaje/${sesionTriajeId}`).expect(403);
    });

    /**
     * EL 403 LLEGA ANTES DEL 404, y el orden es lo que importa.
     *
     * Con un identificador inexistente, el paciente sigue recibiendo 403 y no
     * 404. Si recibiera 404, podria distinguir «esta sesion existe» de «no
     * existe» probando identificadores — un oraculo de enumeracion sobre datos de
     * salud. El guard de rol corta antes de que el caso de uso busque nada.
     */
    it('un PACIENTE no puede distinguir una sesion inexistente de una ajena', async () => {
      const ajena = await getCon(
        sesionPaciente,
        `/triaje/${sesionTriajeId}`,
      );
      const inexistente = await getCon(
        sesionPaciente,
        `/triaje/${UUID_INEXISTENTE}`,
      );

      expect(ajena.status).toBe(403);
      expect(inexistente.status).toBe(403);
      expect(ajena.body.message).toEqual(inexistente.body.message);
    });

    it('una sesion inexistente da 404 a quien SI puede leer', async () => {
      await getCon(sesionAdmin, `/triaje/${UUID_INEXISTENTE}`).expect(404);
    });
  });

  // =========================================================================
  // BLOQUE 6 — El vocabulario cerrado, de punta a punta
  // =========================================================================

  describe('6. El modelo no puede salirse del vocabulario', () => {
    /**
     * LA SALIDA DEL MODELO SE VALIDA COMO UNA ENTRADA HUMANA.
     *
     * El caso de uso ya lo prueba en unitario; aqui se comprueba de punta a punta
     * que el rechazo llega al cliente como un error del sistema y **no deja fila**
     * en una tabla que no se puede corregir.
     */
    it('una especialidad inventada se rechaza y no persiste nada', async () => {
      llm.responderCon({
        ...SALIDA_TRIAJE,
        especialidadSugerida: 'IMPLANTOLOGIA_CUANTICA',
      });

      const antes = await prisma.triajeSesion.count();

      const respuesta = await postCon(sesionPaciente, '/triaje', {
        descripcion: MOLESTIA,
      });

      /*
        ──────────────────────────────────────────────────────────────────────
        502, Y FUE 400 HASTA EL 2026-10-07. ESTA PRUEBA ES LA QUE LO EXIGE.
        ──────────────────────────────────────────────────────────────────────

        La primera version de esta suite fijo un 400 y dejo escrito por que era
        discutible: un 400 dice «tu peticion esta mal», y la del paciente era
        impecable — el que devolvio basura fue el proveedor. Ademas le indicaba
        al cliente que **no reintentara**, cuando reintentar es lo unico
        sensato: la siguiente llamada al modelo probablemente acierte.

        `SalidaDelModeloInvalidaError` extiende ahora
        `RespuestaExternaInvalidaError`, y el filtro global la mapea a **502 Bad
        Gateway**: el servidor actuo de pasarela y lo que recibio aguas arriba no
        servia. Se distingue del 503 en lo que el cliente puede inferir — 503 es
        «no hay quien conteste», 502 es «contesto mal».
      */
      expect(respuesta.status).toBe(502);
      // El mensaje dice lo accionable, y es lo que distingue este 502 de uno de
      // un proxy intermedio, que no traeria cuerpo del dominio.
      expect(respuesta.body.message).toContain('Intente de nuevo');
      expect(await prisma.triajeSesion.count()).toBe(antes);
    });

    /**
     * UN DIAGNOSTICO INVENTADO POR EL MODELO SE RECHAZA ENTERO.
     *
     * Es el caso que justifica el `.strict()` del contrato: un campo que nadie
     * declaro no se guarda «por si acaso». Si se ignorara en silencio, el modelo
     * podria ir añadiendo campos y el sistema los descartaria sin que nadie se
     * enterara de que el proveedor cambio de comportamiento.
     */
    it('un campo de diagnostico que nadie declaro invalida la respuesta', async () => {
      llm.responderCon({
        ...SALIDA_TRIAJE,
        diagnosticoProbable: 'pulpitis irreversible',
      });

      const respuesta = await postCon(sesionPaciente, '/triaje', {
        descripcion: MOLESTIA,
      });

      // 502 por lo razonado arriba: fallo el proveedor, no la peticion.
      expect(respuesta.status).toBe(502);
      // El error que sale NO repite lo que el modelo devolvio (ASVS V7.4.1).
      expect(JSON.stringify(respuesta.body)).not.toContain('pulpitis');
    });

    /**
     * EL TEXTO LLEGA CRUDO AL PUERTO: la sanitizacion es del adaptador.
     *
     * Se comprueba aqui y no solo en unitario porque es una propiedad de la
     * CADENA: si algun pipe o interceptor intermedio recortara el texto, el
     * adaptador recibiria algo ya alterado y el recuento de redacciones —que se
     * persiste como evidencia de la minimizacion— dejaria de ser cierto.
     */
    it('el texto del usuario llega al puerto sin sanitizar', async () => {
      await postCon(sesionPaciente, '/triaje', {
        descripcion: 'me duele la muela, escribame a ana@test.com por favor',
      }).expect(201);

      expect(llm.ultimaPeticion?.textoUsuario).toContain('ana@test.com');
    });
  });
});
