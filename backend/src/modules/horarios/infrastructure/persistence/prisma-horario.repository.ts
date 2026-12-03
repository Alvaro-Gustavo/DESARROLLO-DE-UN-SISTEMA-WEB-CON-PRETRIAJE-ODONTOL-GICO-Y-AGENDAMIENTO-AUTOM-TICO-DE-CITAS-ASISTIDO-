import { Injectable } from '@nestjs/common';
import {
  DiaSemana as DiaSemanaPrisma,
  ExcepcionHorario as ExcepcionPrisma,
  HorarioLaboral as HorarioPrisma,
  Prisma,
} from '@prisma/client';

import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  DatosNuevaExcepcion,
  ExcepcionHorario,
} from '../../domain/entities/excepcion-horario.entity';
import {
  BandaDeDia,
  JornadaSemanal,
} from '../../domain/entities/jornada-semanal.entity';
import {
  BandasSolapadasError,
  DoctorDeJornadaNoEncontradoError,
} from '../../domain/errors/horarios.errors';
import {
  HorarioRepositoryPort,
  RangoDeFechas,
} from '../../domain/ports/horario.repository.port';
import { BandaHoraria } from '../../domain/value-objects/banda-horaria.vo';
import { DiaSemana } from '../../domain/value-objects/dia-semana.vo';

/** Violacion de clave foranea (SQLSTATE 23503). */
const P2003_FK = 'P2003';

/**
 * SQLSTATE de `exclusion_violation`.
 *
 * Lo emite `excl_horarios_doctor_sin_solapamiento` cuando dos bandas del mismo
 * dia se cruzan. Prisma no tiene codigo propio para las restricciones EXCLUDE
 * —su catalogo cubre unique, FK y check—, asi que llega como
 * `PrismaClientUnknownRequestError` con el texto crudo del motor; de ahi que la
 * deteccion se haga sobre el SQLSTATE y el nombre del constraint, igual que en
 * `PrismaCitaRepository`.
 *
 * EN TEORIA ESTE CAMINO NO SE ALCANZA: `JornadaSemanal.crear` ya rechaza el
 * solapamiento antes de llegar aqui, y con mejor mensaje. Se traduce igualmente
 * porque la alternativa es que un fallo de esa validacion salga al cliente como
 * un 500: el motor es la red de seguridad, no la via normal.
 */
const SQLSTATE_EXCLUSION = '23P01';
const NOMBRE_CONSTRAINT_EXCLUSION = 'excl_horarios_doctor_sin_solapamiento';

/**
 * Adaptador de persistencia de horarios laborales con Prisma.
 *
 * Unica clase del modulo que conoce @prisma/client. Traduce en ambos sentidos
 * entre las filas `horarios_laborales` / `excepciones_horario` y las entidades
 * de dominio, y convierte los codigos del motor en errores de negocio.
 *
 * La conversion de representacion ocurre aqui y en un solo sitio: la base guarda
 * minutos desde medianoche (`SMALLINT`) y el dominio trabaja con `MinutoDelDia`.
 */
@Injectable()
export class PrismaHorarioRepository implements HorarioRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async obtenerJornada(doctorId: string): Promise<JornadaSemanal> {
    const filas = await this.prisma.horarioLaboral.findMany({
      where: { doctorId },
      // Por dia y luego por hora: es el orden en que se lee un horario y el que
      // espera `JornadaSemanal.reconstituir`, que no reordena.
      orderBy: [{ diaSemana: 'asc' }, { minutoInicio: 'asc' }],
    });

    return JornadaSemanal.reconstituir(filas.map((fila) => aBandaDeDia(fila)));
  }

  /**
   * Reemplaza la jornada completa en UNA transaccion.
   *
   * `deleteMany` + `createMany` dentro de `$transaction` y no dos llamadas
   * sueltas: entre un borrado y una insercion independientes, el profesional se
   * queda sin jornada, y si la insercion fallara se quedaria asi. La transaccion
   * hace que el reemplazo sea todo o nada.
   *
   * `createMany` en vez de N `create`: una sola sentencia INSERT con todas las
   * filas. Con una jornada tipica son del orden de diez bandas, y diez viajes a
   * la base dentro de una transaccion abierta es tiempo de bloqueo sin motivo.
   */
  async reemplazarJornada(
    doctorId: string,
    jornada: JornadaSemanal,
  ): Promise<JornadaSemanal> {
    const filas = jornada.todas().map(({ dia, banda }) => ({
      doctorId,
      diaSemana: dia as DiaSemanaPrisma,
      minutoInicio: banda.inicio.valor,
      minutoFin: banda.fin.valor,
    }));

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.horarioLaboral.deleteMany({ where: { doctorId } });

        // Una jornada vacia es valida —significa que el profesional no
        // atiende—, y `createMany` con lista vacia es un viaje a la base que no
        // escribe nada.
        if (filas.length > 0) {
          await tx.horarioLaboral.createMany({ data: filas });
        }
      });
    } catch (error) {
      if (esViolacionDeExclusion(error)) {
        throw BandasSolapadasError.detectadaPorElMotor();
      }
      if (esCodigoPrisma(error, P2003_FK)) {
        throw new DoctorDeJornadaNoEncontradoError();
      }
      throw error;
    }

    return this.obtenerJornada(doctorId);
  }

  async existeDoctor(doctorId: string): Promise<boolean> {
    const encontrado = await this.prisma.doctor.findUnique({
      where: { id: doctorId },
      // Solo el id: no hace falta traer especialidad ni colegiatura para
      // responder una pregunta de existencia.
      select: { id: true },
    });

    return encontrado !== null;
  }

  async crearExcepcion(datos: DatosNuevaExcepcion): Promise<ExcepcionHorario> {
    try {
      const fila = await this.prisma.excepcionHorario.create({
        data: {
          doctorId: datos.doctorId,
          fecha: datos.fecha,
          disponible: datos.disponible,
          minutoInicio: datos.tramo?.inicio.valor ?? null,
          minutoFin: datos.tramo?.fin.valor ?? null,
          motivo: datos.motivo ?? null,
          registradoPor: datos.registradoPor,
        },
      });

      return aExcepcion(fila);
    } catch (error) {
      if (esCodigoPrisma(error, P2003_FK)) {
        throw new DoctorDeJornadaNoEncontradoError();
      }
      throw error;
    }
  }

  async listarExcepciones(
    doctorId: string,
    rango: RangoDeFechas,
  ): Promise<readonly ExcepcionHorario[]> {
    const filas = await this.prisma.excepcionHorario.findMany({
      where: {
        doctorId,
        // Ambos extremos inclusivos, como declara el puerto: `lte` y no `lt`,
        // para que consultar un solo dia —desde = hasta— devuelva ese dia.
        fecha: { gte: rango.desde, lte: rango.hasta },
      },
      // El id desempata las excepciones de la misma fecha para que el orden sea
      // estable entre llamadas; sin el, PostgreSQL no lo garantiza.
      orderBy: [{ fecha: 'asc' }, { id: 'asc' }],
    });

    return filas.map((fila) => aExcepcion(fila));
  }

  async buscarExcepcionPorId(id: string): Promise<ExcepcionHorario | null> {
    const fila = await this.prisma.excepcionHorario.findUnique({
      where: { id },
    });

    return fila === null ? null : aExcepcion(fila);
  }

  async eliminarExcepcion(id: string): Promise<void> {
    // `deleteMany` y no `delete`: el caso de uso ya comprobo que existe, y
    // `delete` lanzaria P2025 si otra peticion la retiro en ese intervalo.
    // Borrar algo ya borrado es el resultado que se buscaba, no un error.
    await this.prisma.excepcionHorario.deleteMany({ where: { id } });
  }
}

/** Fila de `horarios_laborales` -> tramo de dominio situado en su dia. */
const aBandaDeDia = (fila: HorarioPrisma): BandaDeDia => ({
  dia: DiaSemana[fila.diaSemana],
  banda: BandaHoraria.desdePersistencia(fila.minutoInicio, fila.minutoFin),
});

/** Fila de `excepciones_horario` -> entidad de dominio. */
const aExcepcion = (fila: ExcepcionPrisma): ExcepcionHorario =>
  ExcepcionHorario.reconstituir({
    id: fila.id,
    doctorId: fila.doctorId,
    fecha: fila.fecha,
    disponible: fila.disponible,
    // Los dos minutos van juntos o no van (CHECK chk_excepcion_tramo_completo),
    // asi que basta comprobar uno para saber si hay tramo.
    tramo:
      fila.minutoInicio === null || fila.minutoFin === null
        ? undefined
        : BandaHoraria.desdePersistencia(fila.minutoInicio, fila.minutoFin),
    motivo: fila.motivo ?? undefined,
    registradoPor: fila.registradoPor,
    creadoEn: fila.creadoEn,
  });

const esCodigoPrisma = (error: unknown, codigo: string): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === codigo;

/**
 * ¿Es el rechazo del EXCLUDE de horarios?
 *
 * Se exige el SQLSTATE **y** el nombre del constraint: el sistema tiene dos
 * restricciones EXCLUDE —esta y la de citas— y ambas emiten 23P01. Sin
 * distinguirlas, un solapamiento de citas que llegara por aqui se reportaria
 * como bandas horarias cruzadas.
 */
const esViolacionDeExclusion = (error: unknown): boolean => {
  if (!(error instanceof Error)) {
    return false;
  }

  return (
    error.message.includes(SQLSTATE_EXCLUSION) &&
    error.message.includes(NOMBRE_CONSTRAINT_EXCLUSION)
  );
};
