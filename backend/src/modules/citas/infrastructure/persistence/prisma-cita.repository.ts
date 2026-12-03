import { Injectable } from '@nestjs/common';
import {
  Cita as CitaPrisma,
  EstadoCita as EstadoCitaPrisma,
  Prisma,
} from '@prisma/client';

import { PaginaDe } from '../../../../shared/domain/pagina';
import {
  bloquearAgendaDelOdontologo,
  esAbortoPorConcurrencia,
} from '../../../../shared/infrastructure/prisma/agenda-concurrente';
import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import { Cita, DatosNuevaCita } from '../../domain/entities/cita.entity';
import {
  CitaNoEncontradaError,
  ConflictoDeConcurrenciaEnCitasError,
  ReferenciaDeCitaNoEncontradaError,
  SolapamientoCitasError,
} from '../../domain/errors/citas.errors';
import {
  CitaRepositoryPort,
  CriteriosListadoCitas,
} from '../../domain/ports/cita.repository.port';
import type { CitaHistorica } from '../../domain/riesgo-inasistencia';
import { EstadoCita } from '../../domain/value-objects/estado-cita.vo';
import { RangoHorario } from '../../domain/value-objects/rango-horario.vo';

/** La fila a actualizar o borrar no existe. */
const P2025_NO_ENCONTRADO = 'P2025';
/** Violacion de clave foranea (SQLSTATE 23503). */
const P2003_FK = 'P2003';

/**
 * SQLSTATE de `exclusion_violation`.
 *
 * Es el codigo que emite PostgreSQL cuando `excl_citas_doctor_sin_solapamiento`
 * rechaza una cita cruzada. Prisma NO tiene un codigo Pxxxx propio para las
 * restricciones EXCLUDE —su catalogo cubre unique, FK y check—, asi que el
 * error llega como PrismaClientUnknownRequestError con el texto crudo del
 * motor. De ahi que la deteccion se haga sobre el SQLSTATE y el nombre del
 * constraint, y no sobre `error.code`.
 */
const SQLSTATE_EXCLUSION = '23P01';
const NOMBRE_CONSTRAINT_EXCLUSION = 'excl_citas_doctor_sin_solapamiento';

/**
 * Adaptador de persistencia de Citas con Prisma.
 *
 * Unica clase del modulo que conoce @prisma/client. Ademas del mapeo fila <->
 * entidad, carga con la traduccion mas importante del sistema: convertir el
 * rechazo del EXCLUDE en un error de negocio. Si ese rechazo se escapara de
 * aqui, el filtro global lo clasificaria como desconocido y recepcion recibiria
 * un 500 "Error interno del servidor" al intentar agendar sobre una franja
 * ocupada — un fallo previsto, y de los mas frecuentes, presentado como avería.
 */
@Injectable()
export class PrismaCitaRepository implements CitaRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async crear(datos: DatosNuevaCita): Promise<Cita> {
    try {
      /*
        Transaccion de dos sentencias para que el bloqueo por odontologo dure lo
        mismo que la insercion. Sin el, dos agendamientos simultaneos a la misma
        franja podian matarse con un deadlock (40P01) en vez de perder uno contra
        el EXCLUDE, y el perdedor recibia un 500. Ver `agenda-concurrente.ts`.
      */
      const fila = await this.prisma.$transaction(async (tx) => {
        await bloquearAgendaDelOdontologo(tx, datos.doctorId);

        return tx.cita.create({
          data: {
            pacienteId: datos.pacienteId,
            doctorId: datos.doctorId,
            tipoTratamientoId: datos.tipoTratamientoId,
            triajeSesionId: datos.triajeSesionId ?? null,
            fechaHoraInicio: datos.rango.inicio,
            fechaHoraFin: datos.rango.fin,
            creadoPor: datos.creadoPor,
            /*
              `estado` SOLO se envia si el llamante lo decide.

              Omitirlo deja actuar al DEFAULT 'AGENDADA' de la columna, que es la via
              de recepcion. El autoservicio del paciente si lo envia, porque su cita
              nace RESERVADA con una retencion (RN-05).

              `reservaExpiraEn` viaja junto: el motor exige que una RESERVADA lo
              lleve (`chk_reservada_con_vencimiento`). Si llegara sin el, el INSERT
              falla con 23514 y `traducir` lo convierte en un error de dominio — no
              se crea una retencion perpetua que el barrido no encontraria nunca.
            */
            ...(datos.estado !== undefined ? { estado: datos.estado } : {}),
            ...(datos.reservaExpiraEn !== undefined
              ? { reservaExpiraEn: datos.reservaExpiraEn }
              : {}),
          },
        });
      });

      return this.aDominio(fila);
    } catch (error) {
      throw this.traducir(error);
    }
  }

  async buscarPorId(id: string): Promise<Cita | null> {
    const fila = await this.prisma.cita.findUnique({ where: { id } });
    return fila === null ? null : this.aDominio(fila);
  }

  /**
   * Historial de asistencia para la prediccion de inasistencia.
   *
   * `select` explicito y NO `findMany` completo: solo salen del motor los tres
   * campos que el modelo usa. Traer la entidad entera cargaria identificadores
   * de doctor y tratamiento que el calculo no necesita — y lo que no se lee no
   * se puede filtrar por error hacia una respuesta.
   *
   * Orden descendente porque el factor de recencia mira las ultimas citas; asi
   * el `take` recorta por el extremo correcto. Con orden ascendente, el limite
   * dejaria fuera justamente las mas informativas.
   */
  async historialDeAsistencia(
    pacienteId: string,
    limite: number,
  ): Promise<readonly CitaHistorica[]> {
    const filas = await this.prisma.cita.findMany({
      where: { pacienteId },
      select: { estado: true, fechaHoraInicio: true, creadoEn: true },
      orderBy: { fechaHoraInicio: 'desc' },
      take: limite,
    });

    return filas.map((f) => ({
      estado: f.estado as EstadoCita,
      fechaHoraInicio: f.fechaHoraInicio,
      creadoEn: f.creadoEn,
    }));
  }

  async listar(criterios: CriteriosListadoCitas): Promise<PaginaDe<Cita>> {
    const where: Prisma.CitaWhereInput = {};

    if (criterios.doctorId !== undefined) {
      where.doctorId = criterios.doctorId;
    }
    if (criterios.pacienteId !== undefined) {
      where.pacienteId = criterios.pacienteId;
    }
    if (criterios.estado !== undefined) {
      where.estado = criterios.estado as EstadoCitaPrisma;
    }

    // Ventana por SOLAPAMIENTO, no por igualdad de inicio. Una cita que empieza
    // el dia anterior y termina dentro de la ventana ocupa parte de ella y
    // tiene que aparecer; filtrar por `fechaHoraInicio >= desde` la haria
    // desaparecer de la agenda del dia. Es la misma semantica `[)` del EXCLUDE:
    // empieza antes del fin de la ventana Y termina despues de su inicio.
    if (criterios.hasta !== undefined) {
      where.fechaHoraInicio = { lt: criterios.hasta };
    }
    if (criterios.desde !== undefined) {
      where.fechaHoraFin = { gt: criterios.desde };
    }

    const saltar = (criterios.pagina - 1) * criterios.tamanoPagina;

    // $transaction para que el total y la pagina se lean de forma consistente:
    // sin ella, agendar una cita entre ambas consultas devolveria un `total`
    // que no corresponde a los items servidos.
    const [total, filas] = await this.prisma.$transaction([
      this.prisma.cita.count({ where }),
      this.prisma.cita.findMany({
        where,
        skip: saltar,
        take: criterios.tamanoPagina,
        // Orden cronologico, que es como se lee una agenda. El id desempata las
        // citas que empiezan en el mismo instante —posible entre doctores
        // distintos— para que la paginacion sea estable: sin ORDER BY total,
        // PostgreSQL no garantiza el mismo orden entre paginas y un registro
        // podria repetirse en dos o no salir en ninguna.
        orderBy: [{ fechaHoraInicio: 'asc' }, { id: 'asc' }],
      }),
    ]);

    return {
      items: filas.map((fila) => this.aDominio(fila)),
      total,
      pagina: criterios.pagina,
      tamanoPagina: criterios.tamanoPagina,
    };
  }

  async actualizarEstado(cita: Cita): Promise<Cita> {
    try {
      const fila = await this.prisma.cita.update({
        where: { id: cita.id },
        // SOLO el estado. Nunca el rango ni las claves foraneas: volcar la
        // entidad entera dejaria que una instancia leida hace rato reescribiera
        // la franja con valores obsoletos, reabriendo un solapamiento que el
        // EXCLUDE ya habia impedido.
        data: { estado: cita.estado as EstadoCitaPrisma },
      });

      return this.aDominio(fila);
    } catch (error) {
      if (this.esCodigoPrisma(error, P2025_NO_ENCONTRADO)) {
        throw new CitaNoEncontradaError();
      }
      throw this.traducir(error);
    }
  }

  /**
   * Traduce los errores del motor a errores de dominio.
   *
   * El caso del EXCLUDE necesita un tratamiento distinto al de las demas
   * restricciones. Prisma modela unique (P2002), FK (P2003) y check (P2010/otros)
   * con codigos propios, pero NO las restricciones de exclusion: ese rechazo
   * llega como PrismaClientUnknownRequestError con el mensaje crudo de
   * PostgreSQL dentro.
   *
   * Por eso se inspecciona el texto buscando DOS marcas a la vez: el SQLSTATE
   * 23P01 y el nombre del constraint. Exigir ambas evita dos falsos positivos:
   * confundirlo con otra restriccion de exclusion que se anada en el futuro, y
   * que una cadena de datos del usuario que contuviera '23P01' disparara la
   * traduccion.
   *
   * Si no reconoce el error lo devuelve tal cual. Un 500 honesto es mejor que
   * un 409 con el mensaje equivocado.
   */
  private traducir(error: unknown): unknown {
    if (this.esCodigoPrisma(error, P2003_FK)) {
      return new ReferenciaDeCitaNoEncontradaError();
    }

    if (this.esViolacionDeExclusion(error)) {
      return new SolapamientoCitasError();
    }

    // Despues del solapamiento: si fuera las dos cosas, lo informativo es que la
    // franja esta ocupada.
    if (esAbortoPorConcurrencia(error)) {
      return new ConflictoDeConcurrenciaEnCitasError();
    }

    return error;
  }

  private esViolacionDeExclusion(error: unknown): boolean {
    if (!(error instanceof Error)) {
      return false;
    }

    // Se concatena el mensaje con `meta` porque el conector deja el texto del
    // motor en uno u otro sitio segun la version y el tipo de error.
    const conMeta = error as Error & { meta?: unknown };
    const texto = `${error.message} ${JSON.stringify(conMeta.meta ?? '')}`;

    return (
      texto.includes(SQLSTATE_EXCLUSION) &&
      texto.includes(NOMBRE_CONSTRAINT_EXCLUSION)
    );
  }

  /**
   * Fila de Prisma -> entidad de dominio.
   *
   * Usa `reconstituir` y `desdePersistencia`: la lectura NO revalida. Una fila
   * escrita bajo una version anterior de las reglas —un rango mas largo del que
   * hoy se admite— tiene que poder leerse, o endurecer una regla volveria
   * ilegibles citas ya existentes, imposibles incluso de cancelar.
   *
   * El enum de Prisma y el del dominio tienen los mismos valores pero son tipos
   * distintos a proposito. La conversion se hace aqui, que es la frontera.
   */
  /**
   * Barrido de reservas vencidas (RN-05).
   *
   * UNA SOLA SENTENCIA, con el estado en el `where`. Ese filtro es lo que hace la
   * operacion segura y repetible: no puede tocar una cita que ya se confirmo
   * —porque entonces su estado no es RESERVADA— ni volver a mover una que ya se
   * expiro. Dos barridos simultaneos son indistinguibles de uno.
   *
   * NO lleva `try/catch`: no hay nada que traducir. `updateMany` sobre una columna
   * de enum, sin claves foraneas ni restricciones de exclusion en juego, no emite
   * ninguno de los errores que `traducir` conoce. Envolverlo sugeriria un fallo
   * previsto que aqui no existe.
   */
  async expirarReservasVencidas(ahora: Date): Promise<number> {
    const resultado = await this.prisma.cita.updateMany({
      where: {
        estado: EstadoCitaPrisma.RESERVADA,
        // Estricto, igual que `RetencionDeReserva.haVencido`: la que vence
        // exactamente ahora todavia no esta vencida.
        reservaExpiraEn: { lt: ahora },
      },
      data: { estado: EstadoCitaPrisma.EXPIRADA },
    });

    return resultado.count;
  }

  private aDominio(fila: CitaPrisma): Cita {
    return Cita.reconstituir({
      id: fila.id,
      pacienteId: fila.pacienteId,
      doctorId: fila.doctorId,
      tipoTratamientoId: fila.tipoTratamientoId,
      triajeSesionId: fila.triajeSesionId ?? undefined,
      rango: RangoHorario.desdePersistencia(
        fila.fechaHoraInicio,
        fila.fechaHoraFin,
      ),
      estado: EstadoCita[fila.estado],
      reservaExpiraEn: fila.reservaExpiraEn ?? undefined,
      creadoPor: fila.creadoPor,
      creadoEn: fila.creadoEn,
    });
  }

  private esCodigoPrisma(error: unknown, codigo: string): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === codigo
    );
  }
}
