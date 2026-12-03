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

/**
 * Pruebas E2E de la Rejilla de Disponibilidad (RF-06, RN-01, RN-03, RN-04).
 *
 * Las unitarias ya cubren la aritmetica de la rejilla con datos en memoria. Esta
 * suite comprueba lo que allí no se puede ver, y cada bloque existe por algo que
 * fallaria en silencio:
 *
 *   BLOQUE 2 — LA ZONA HORARIA CONTRA POSTGRES DE VERDAD. Una cita se inserta con
 *   un `timestamptz` y el hueco se calcula desde minutos locales. Si el
 *   desplazamiento de +4 h estuviera mal, la rejilla bloquearia un hueco
 *   desplazado cuatro horas y el error solo se veria comparando dos sistemas de
 *   coordenadas distintos — exactamente lo que esta suite hace.
 *
 *   BLOQUE 4 — PARIDAD CON EL EXCLUDE. La lista de estados que no ocupan agenda
 *   se declara dos veces: en el predicado del constraint y en el adaptador. Aqui
 *   se LEE el predicado real de `pg_constraint` y se comprueba que coincide. Si
 *   alguien anade un estado a uno y no al otro, la rejilla y el motor discreparian:
 *   o se ofertan huecos que el INSERT rechaza, o se esconden huecos validos.
 *
 *   BLOQUE 5 — RN-05 DE VERDAD. Una cita CANCELADA y una EXPIRADA tienen que
 *   LIBERAR su franja. Es la razon de ser del predicado del EXCLUDE, y la unica
 *   forma de comprobarlo es con filas reales en los dos estados.
 *
 *   BLOQUE 6 — EL PACIENTE PUEDE LLAMARLO. Es el primer endpoint de toda la cadena
 *   de reserva accesible al rol PACIENTE, y tambien se verifica lo que NO sale en
 *   la respuesta: ni un identificador de paciente, ni de cita, ni de tratamiento.
 *
 * Igual que las otras suites, se neutraliza el almacen del throttler.
 */

const PASSWORD = 'Passw0rd-E2E-Duodent-2026';
const EMAIL_ADMIN = 'e2e.disp.admin@duodent.test';
const EMAIL_ODONTOLOGO = 'e2e.disp.odontologo@duodent.test';
const EMAIL_PACIENTE = 'e2e.disp.paciente@duodent.test';
const EMAIL_OTRO_PACIENTE = 'e2e.disp.paciente.otro@duodent.test';
const EMAILS = [
  EMAIL_ADMIN,
  EMAIL_ODONTOLOGO,
  EMAIL_PACIENTE,
  EMAIL_OTRO_PACIENTE,
];

const COOKIE_SESION = 'duodent_session';
const COOKIE_CSRF = 'csrf_token';

const UUID_INEXISTENTE = '99999999-9999-4999-8999-999999999999';

/**
 * Lunes y martes de una semana del futuro.
 *
 * El futuro importa: RN-03 descarta lo que esta a menos de 2 h, y una fecha
 * pasada daria una rejilla vacia en todas las pruebas. Se eligen dias concretos
 * y verificados, no «hoy + n», para que la suite no cambie de comportamiento
 * segun el dia en que se ejecute.
 */
const LUNES = '2027-03-15';
const MARTES = '2027-03-16';
const SABADO = '2027-03-20';

const DIAS_LABORABLES = [
  'LUNES',
  'MARTES',
  'MIERCOLES',
  'JUEVES',
  'VIERNES',
] as const;

/**
 * Un `HH:MM` local del consultorio, como instante real.
 *
 * 09:00 en La Paz son las 13:00 UTC: el desplazamiento fijo de +4 h. Se calcula
 * aqui A MANO, sin usar `FechaLocal`, y es deliberado: si la prueba usara el
 * mismo VO que el codigo que verifica, un error de signo en el desplazamiento
 * pasaria inadvertido porque los dos lados se equivocarian igual.
 */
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

interface HuecoRespuesta {
  readonly inicio: string;
  readonly fin: string;
  readonly inicioUtc: string;
  readonly finUtc: string;
}

interface DiaRespuesta {
  readonly fecha: string;
  readonly huecos: HuecoRespuesta[];
  readonly motivoSinHuecos: string | null;
}

interface DisponibilidadRespuesta {
  readonly doctorId: string;
  readonly duracionEfectivaMinutos: number;
  readonly zona: string;
  readonly dias: DiaRespuesta[];
}

describe('Rejilla de disponibilidad (E2E)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;

  const ids: Record<string, string> = {};
  let doctorId: string;
  let pacienteId: string;
  let tipoTratamientoId: string;

  let sesionAdmin: Sesion;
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

    await verificarEsquema();
    await limpiar();

    const passwordHash = await argon2.hash(PASSWORD, PARAMETROS_ARGON2ID);
    const cuentas: Array<[string, RolUsuario]> = [
      [EMAIL_ADMIN, RolUsuario.SUPERADMIN],
      [EMAIL_ODONTOLOGO, RolUsuario.ODONTOLOGO],
      [EMAIL_PACIENTE, RolUsuario.PACIENTE],
      [EMAIL_OTRO_PACIENTE, RolUsuario.PACIENTE],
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
        numeroColegiatura: 'DISP-1111',
      },
    });
    doctorId = doctor.id;

    const paciente = await prisma.paciente.create({
      data: {
        usuarioId: ids[EMAIL_PACIENTE],
        responsableUsuarioId: ids[EMAIL_PACIENTE],
        nombreCompleto: 'Paciente De Disponibilidad',
        fechaNacimiento: new Date('1990-05-20T00:00:00.000Z'),
        telefonoContacto: null,
      },
    });
    pacienteId = paciente.id;

    const tipo = await prisma.tipoTratamiento.create({
      data: {
        doctorId,
        nombre: 'Control de disponibilidad',
        precioBase: '100.00',
        duracionMinutos: 30,
      },
    });
    tipoTratamientoId = tipo.id;

    // Jornada tipica de RN-02: L-V 09:00-12:00 y 13:00-20:00.
    await prisma.horarioLaboral.createMany({
      data: DIAS_LABORABLES.flatMap((dia) => [
        { doctorId, diaSemana: dia, minutoInicio: 540, minutoFin: 720 },
        { doctorId, diaSemana: dia, minutoInicio: 780, minutoFin: 1200 },
      ]),
    });

    sesionAdmin = await sesionDe(EMAIL_ADMIN);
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
   * Precondicion explicita.
   *
   * El bloque 4 compara el predicado del EXCLUDE con la lista del adaptador. Si
   * el constraint no existiera, esa comparacion pasaria a verde sin comprobar
   * nada — un falso verde sobre la afirmacion mas fuerte de la suite.
   */
  async function verificarEsquema(): Promise<void> {
    const filas = await prisma.$queryRaw<
      Array<{ conname: string; definicion: string }>
    >`
      SELECT conname, pg_get_constraintdef(oid) AS definicion
        FROM pg_constraint
       WHERE conrelid = 'citas'::regclass AND contype = 'x'
    `;

    const exclude = filas.find(
      (f) => f.conname === 'excl_citas_doctor_sin_solapamiento',
    );
    if (exclude === undefined) {
      throw new Error(
        'ABORTADO: falta excl_citas_doctor_sin_solapamiento. Sin el, la ' +
          'paridad entre la rejilla y el motor no se puede verificar.',
      );
    }
    if (!exclude.definicion.includes('tstzrange')) {
      throw new Error(
        'ABORTADO: el EXCLUDE de citas no usa tstzrange. La semantica ' +
          'semiabierta de la rejilla depende de ello.',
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

    // Orden inverso a las dependencias.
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

  const consultar = (
    sesion: Sesion,
    parametros: Record<string, string | number>,
  ) =>
    request(app.getHttpServer())
      .get('/disponibilidad')
      .set('Cookie', `${COOKIE_SESION}=${sesion.cookieSesion}`)
      .query(parametros);

  const crearCita = async (
    fecha: string,
    inicio: string,
    fin: string,
    estado: EstadoCita = EstadoCita.AGENDADA,
  ): Promise<string> => {
    const cita = await prisma.cita.create({
      data: {
        pacienteId,
        doctorId,
        tipoTratamientoId,
        fechaHoraInicio: utc(fecha, inicio),
        fechaHoraFin: utc(fecha, fin),
        estado,
        creadoPor: ids[EMAIL_ADMIN],
        ...(estado === EstadoCita.RESERVADA
          ? { reservaExpiraEn: utc(fecha, '08:00') }
          : {}),
      },
    });

    return cita.id;
  };

  const horasDe = (dia: DiaRespuesta): string[] =>
    dia.huecos.map((h) => h.inicio);

  // ---------------------------------------------------------------- BLOQUE 1

  describe('1. Rejilla de 30 minutos (RN-01)', () => {
    it('devuelve inicios cada 30 min, solo en :00 y :30', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId,
        desde: LUNES,
        hasta: LUNES,
      });

      expect(res.status).toBe(200);
      const cuerpo = res.body as DisponibilidadRespuesta;
      const [dia] = cuerpo.dias;

      expect(dia.huecos).toHaveLength(20);
      expect(horasDe(dia).every((h) => /:(00|30)$/u.test(h))).toBe(true);
      expect(horasDe(dia).slice(0, 3)).toEqual(['09:00', '09:30', '10:00']);
    });

    it('no oferta nada dentro del descanso de 12:00 a 13:00', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId,
        desde: LUNES,
        hasta: LUNES,
      });

      const horas = horasDe((res.body as DisponibilidadRespuesta).dias[0]);

      expect(horas).not.toContain('12:00');
      expect(horas).not.toContain('12:30');
      expect(horas).toContain('11:30');
      expect(horas).toContain('13:00');
    });

    it('un sabado sin jornada responde FUERA_DE_JORNADA, no un 404', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId,
        desde: SABADO,
        hasta: SABADO,
      });

      expect(res.status).toBe(200);
      const [dia] = (res.body as DisponibilidadRespuesta).dias;
      expect(dia.huecos).toEqual([]);
      expect(dia.motivoSinHuecos).toBe('FUERA_DE_JORNADA');
    });

    it('devuelve un dia por cada fecha del rango, vacios incluidos', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId,
        desde: LUNES,
        hasta: SABADO,
      });

      const cuerpo = res.body as DisponibilidadRespuesta;

      expect(cuerpo.dias).toHaveLength(6);
      expect(cuerpo.dias[0].fecha).toBe(LUNES);
      expect(cuerpo.dias[5].fecha).toBe(SABADO);
    });

    it('45 minutos ocupan 2 bloques y la respuesta lo declara (RN-01)', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId,
        desde: LUNES,
        hasta: LUNES,
        duracionMinutos: 45,
      });

      const cuerpo = res.body as DisponibilidadRespuesta;

      expect(cuerpo.duracionEfectivaMinutos).toBe(60);
      expect(cuerpo.dias[0].huecos[0]).toMatchObject({
        inicio: '09:00',
        fin: '10:00',
      });
    });
  });

  // ---------------------------------------------------------------- BLOQUE 2

  describe('2. Zona horaria contra PostgreSQL real', () => {
    it('la respuesta declara la zona del consultorio', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId,
        desde: LUNES,
        hasta: LUNES,
      });

      expect((res.body as DisponibilidadRespuesta).zona).toBe('America/La_Paz');
    });

    it('09:00 local corresponde a las 13:00 UTC en el instante que viaja', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId,
        desde: LUNES,
        hasta: LUNES,
      });

      const primero = (res.body as DisponibilidadRespuesta).dias[0].huecos[0];

      expect(primero.inicio).toBe('09:00');
      expect(primero.inicioUtc).toBe(`${LUNES}T13:00:00.000Z`);
      expect(primero.finUtc).toBe(`${LUNES}T13:30:00.000Z`);
    });

    /*
      LA PRUEBA QUE JUSTIFICA LA SUITE ENTERA.

      La cita se guarda como `timestamptz` y el hueco se calcula desde minutos
      locales. Si el desplazamiento estuviera mal, se bloquearia un hueco
      desplazado cuatro horas —las 14:00 en vez de las 10:00— y nada mas lo
      delataria.
    */
    it('una cita de 10:00 a 11:00 local bloquea exactamente esos dos bloques', async () => {
      const citaId = await crearCita(MARTES, '10:00', '11:00');

      try {
        const res = await consultar(sesionAdmin, {
          doctorId,
          desde: MARTES,
          hasta: MARTES,
        });

        const horas = horasDe((res.body as DisponibilidadRespuesta).dias[0]);

        expect(horas).not.toContain('10:00');
        expect(horas).not.toContain('10:30');
        expect(horas).toContain('09:30');
        expect(horas).toContain('11:00');
        // Y NO se desplaza cuatro horas:
        expect(horas).toContain('14:00');
        expect(horas).toContain('14:30');
      } finally {
        await prisma.cita.delete({ where: { id: citaId } });
      }
    });

    it('una cita contigua no bloquea el hueco siguiente: semiabierto', async () => {
      const citaId = await crearCita(MARTES, '09:00', '10:00');

      try {
        const res = await consultar(sesionAdmin, {
          doctorId,
          desde: MARTES,
          hasta: MARTES,
        });

        const horas = horasDe((res.body as DisponibilidadRespuesta).dias[0]);

        expect(horas).not.toContain('09:00');
        expect(horas).not.toContain('09:30');
        expect(horas).toContain('10:00');
      } finally {
        await prisma.cita.delete({ where: { id: citaId } });
      }
    });
  });

  // ---------------------------------------------------------------- BLOQUE 3

  describe('3. Excepciones de calendario', () => {
    it('un cierre de dia completo vacia el dia', async () => {
      const excepcion = await prisma.excepcionHorario.create({
        data: {
          doctorId,
          fecha: new Date(`${MARTES}T00:00:00.000Z`),
          disponible: false,
          motivo: 'Feriado',
          registradoPor: ids[EMAIL_ADMIN],
        },
      });

      try {
        const res = await consultar(sesionAdmin, {
          doctorId,
          desde: MARTES,
          hasta: MARTES,
        });

        const [dia] = (res.body as DisponibilidadRespuesta).dias;
        expect(dia.huecos).toEqual([]);
        expect(dia.motivoSinHuecos).toBe('CERRADO_POR_EXCEPCION');
      } finally {
        await prisma.excepcionHorario.delete({ where: { id: excepcion.id } });
      }
    });

    it('un cierre parcial recorta solo su tramo', async () => {
      const excepcion = await prisma.excepcionHorario.create({
        data: {
          doctorId,
          fecha: new Date(`${MARTES}T00:00:00.000Z`),
          disponible: false,
          minutoInicio: 600,
          minutoFin: 660,
          motivo: 'Reunion de equipo',
          registradoPor: ids[EMAIL_ADMIN],
        },
      });

      try {
        const res = await consultar(sesionAdmin, {
          doctorId,
          desde: MARTES,
          hasta: MARTES,
        });

        const horas = horasDe((res.body as DisponibilidadRespuesta).dias[0]);

        expect(horas).not.toContain('10:00');
        expect(horas).not.toContain('10:30');
        expect(horas).toContain('09:30');
        expect(horas).toContain('11:00');
      } finally {
        await prisma.excepcionHorario.delete({ where: { id: excepcion.id } });
      }
    });

    it('una apertura extraordinaria abre un sabado', async () => {
      const excepcion = await prisma.excepcionHorario.create({
        data: {
          doctorId,
          fecha: new Date(`${SABADO}T00:00:00.000Z`),
          disponible: true,
          minutoInicio: 540,
          minutoFin: 660,
          motivo: 'Guardia',
          registradoPor: ids[EMAIL_ADMIN],
        },
      });

      try {
        const res = await consultar(sesionAdmin, {
          doctorId,
          desde: SABADO,
          hasta: SABADO,
        });

        const horas = horasDe((res.body as DisponibilidadRespuesta).dias[0]);

        expect(horas).toEqual(['09:00', '09:30', '10:00', '10:30']);
      } finally {
        await prisma.excepcionHorario.delete({ where: { id: excepcion.id } });
      }
    });
  });

  // ---------------------------------------------------------------- BLOQUE 4

  describe('4. Paridad con el predicado del EXCLUDE', () => {
    /*
      LA LISTA DE ESTADOS ESTA DECLARADA DOS VECES y tiene que coincidir.

      En el motor, como predicado de `excl_citas_doctor_sin_solapamiento`; en la
      aplicacion, como `NO_OCUPAN_AGENDA` del adaptador. Si se separaran, la
      rejilla y la base dejarian de estar de acuerdo sin que nada fallara al
      compilar. Esta prueba LEE el predicado real y lo compara.
    */
    it('el EXCLUDE excluye exactamente CANCELADA y EXPIRADA', async () => {
      const [fila] = await prisma.$queryRaw<Array<{ definicion: string }>>`
        SELECT pg_get_constraintdef(oid) AS definicion
          FROM pg_constraint
         WHERE conrelid = 'citas'::regclass
           AND conname = 'excl_citas_doctor_sin_solapamiento'
      `;

      expect(fila.definicion).toContain("'CANCELADA'");
      expect(fila.definicion).toContain("'EXPIRADA'");

      // Ningun otro estado aparece en el predicado.
      const otros = [
        'RESERVADA',
        'AGENDADA',
        'CONFIRMADA',
        'CHECKIN',
        'EN_ATENCION',
        'COMPLETADA',
        'NO_ASISTIO',
      ];
      for (const estado of otros) {
        expect(fila.definicion).not.toContain(`'${estado}'`);
      }
    });

    it('una cita RESERVADA ocupa la franja: RN-05 retiene de verdad', async () => {
      const citaId = await crearCita(
        MARTES,
        '15:00',
        '16:00',
        EstadoCita.RESERVADA,
      );

      try {
        const res = await consultar(sesionAdmin, {
          doctorId,
          desde: MARTES,
          hasta: MARTES,
        });

        const horas = horasDe((res.body as DisponibilidadRespuesta).dias[0]);

        expect(horas).not.toContain('15:00');
        expect(horas).not.toContain('15:30');
      } finally {
        await prisma.cita.delete({ where: { id: citaId } });
      }
    });
  });

  // ---------------------------------------------------------------- BLOQUE 5

  describe('5. Liberacion de la franja (RN-05)', () => {
    it('una cita EXPIRADA libera su franja', async () => {
      const citaId = await crearCita(
        MARTES,
        '16:00',
        '17:00',
        EstadoCita.EXPIRADA,
      );

      try {
        const res = await consultar(sesionAdmin, {
          doctorId,
          desde: MARTES,
          hasta: MARTES,
        });

        const horas = horasDe((res.body as DisponibilidadRespuesta).dias[0]);

        expect(horas).toContain('16:00');
        expect(horas).toContain('16:30');
      } finally {
        await prisma.cita.delete({ where: { id: citaId } });
      }
    });

    it('una cita CANCELADA libera su franja', async () => {
      const citaId = await crearCita(
        MARTES,
        '17:00',
        '18:00',
        EstadoCita.CANCELADA,
      );

      try {
        const res = await consultar(sesionAdmin, {
          doctorId,
          desde: MARTES,
          hasta: MARTES,
        });

        const horas = horasDe((res.body as DisponibilidadRespuesta).dias[0]);

        expect(horas).toContain('17:00');
        expect(horas).toContain('17:30');
      } finally {
        await prisma.cita.delete({ where: { id: citaId } });
      }
    });

    /*
      EL CASO QUE EL PREDICADO DEL EXCLUDE HACE POSIBLE.

      Dos citas en la MISMA franja, una EXPIRADA y otra AGENDADA. Solo pueden
      coexistir porque el predicado excluye la expirada; si el EXCLUDE no lo
      hiciera, este INSERT fallaria con 23P01. Y la rejilla tiene que ver la
      franja ocupada por la viva, no libre por la muerta.
    */
    it('una expirada y una viva en la misma franja: manda la viva', async () => {
      const expirada = await crearCita(
        MARTES,
        '18:00',
        '19:00',
        EstadoCita.EXPIRADA,
      );
      const viva = await crearCita(
        MARTES,
        '18:00',
        '19:00',
        EstadoCita.AGENDADA,
      );

      try {
        const res = await consultar(sesionAdmin, {
          doctorId,
          desde: MARTES,
          hasta: MARTES,
        });

        const horas = horasDe((res.body as DisponibilidadRespuesta).dias[0]);

        expect(horas).not.toContain('18:00');
        expect(horas).not.toContain('18:30');
        expect(horas).toContain('19:00');
      } finally {
        await prisma.cita.deleteMany({ where: { id: { in: [expirada, viva] } } });
      }
    });
  });

  // ---------------------------------------------------------------- BLOQUE 6

  describe('6. Acceso y minimizacion de datos', () => {
    it('el PACIENTE puede consultar la disponibilidad', async () => {
      const res = await consultar(sesionPaciente, {
        doctorId,
        desde: LUNES,
        hasta: LUNES,
      });

      expect(res.status).toBe(200);
      expect((res.body as DisponibilidadRespuesta).dias[0].huecos).toHaveLength(
        20,
      );
    });

    it('el ODONTOLOGO tambien', async () => {
      const res = await consultar(sesionOdontologo, {
        doctorId,
        desde: LUNES,
        hasta: LUNES,
      });

      expect(res.status).toBe(200);
    });

    it('sin sesion responde 401', async () => {
      const res = await request(app.getHttpServer())
        .get('/disponibilidad')
        .query({ doctorId, desde: LUNES, hasta: LUNES });

      expect(res.status).toBe(401);
    });

    /*
      LO QUE NO SALE EN LA RESPUESTA.

      Con una cita real en la agenda, el cuerpo no puede contener ni el paciente,
      ni la cita, ni el tratamiento. La garantia es estructural —`AgendaOcupadaPort`
      no tiene esos campos— y esta prueba la fija sobre el JSON de verdad.
    */
    it('la respuesta no filtra de quien es la cita que ocupa la franja', async () => {
      const citaId = await crearCita(LUNES, '10:00', '11:00');

      try {
        const res = await consultar(sesionPaciente, {
          doctorId,
          desde: LUNES,
          hasta: LUNES,
        });

        const crudo = JSON.stringify(res.body);

        expect(crudo).not.toContain(pacienteId);
        expect(crudo).not.toContain(citaId);
        expect(crudo).not.toContain(tipoTratamientoId);
        expect(crudo).not.toContain('Paciente De Disponibilidad');
      } finally {
        await prisma.cita.delete({ where: { id: citaId } });
      }
    });
  });

  // ---------------------------------------------------------------- BLOQUE 7

  describe('7. Validacion de la peticion', () => {
    it('un doctor inexistente da 404, no una rejilla vacia', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId: UUID_INEXISTENTE,
        desde: LUNES,
        hasta: LUNES,
      });

      expect(res.status).toBe(404);
    });

    it('un doctorId que no es UUID da 400', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId: 'no-es-uuid',
        desde: LUNES,
        hasta: LUNES,
      });

      expect(res.status).toBe(400);
    });

    it('una fecha mal formada da 400', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId,
        desde: '15/03/2027',
        hasta: LUNES,
      });

      expect(res.status).toBe(400);
    });

    it('una fecha que no existe en el calendario da 400', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId,
        desde: '2027-02-30',
        hasta: '2027-02-30',
      });

      expect(res.status).toBe(400);
    });

    it('la ventana al reves da 400', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId,
        desde: MARTES,
        hasta: LUNES,
      });

      expect(res.status).toBe(400);
    });

    it('una ventana mayor que el techo da 400', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId,
        desde: '2027-03-15',
        hasta: '2027-09-15',
      });

      expect(res.status).toBe(400);
    });

    it('un parametro no declarado se rechaza (forbidNonWhitelisted)', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId,
        desde: LUNES,
        hasta: LUNES,
        inventado: 'si',
      });

      expect(res.status).toBe(400);
    });

    it('duracionMinutos llega como texto y se convierte', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId,
        desde: LUNES,
        hasta: LUNES,
        duracionMinutos: '45',
      });

      expect(res.status).toBe(200);
      expect((res.body as DisponibilidadRespuesta).duracionEfectivaMinutos).toBe(
        60,
      );
    });

    it('una duracion mayor que la jornada maxima da 400', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId,
        desde: LUNES,
        hasta: LUNES,
        duracionMinutos: 481,
      });

      expect(res.status).toBe(400);
    });

    /*
      EL DETALLE DEL 400 NO LLEGA AL CLIENTE.

      `AllExceptionsFilter` sustituye el mensaje de los errores de dominio por un
      texto generico, y es la deuda transversal que la nota de contexto registra.
      Se fija aqui para que no se afirme lo contrario: el texto del error de
      ventana invalida NO viaja.
    */
    it('el 400 de ventana invalida no revela el motivo del dominio', async () => {
      const res = await consultar(sesionAdmin, {
        doctorId,
        desde: MARTES,
        hasta: LUNES,
      });

      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).not.toContain('anterior a la inicial');
    });
  });
});
