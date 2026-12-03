import { Injectable } from '@nestjs/common';
import { EstadoCita as EstadoCitaPrisma, Prisma } from '@prisma/client';

import { PaginaDe } from '../../../../shared/domain/pagina';
import {
  bloquearAgendaDelOdontologo,
  esAbortoPorConcurrencia,
} from '../../../../shared/infrastructure/prisma/agenda-concurrente';
import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import { EstadoCita } from '../../../citas/domain/value-objects/estado-cita.vo';
import {
  EstadoSolicitud,
  SolicitudDeReprogramacion,
} from '../../domain/entities/solicitud-de-reprogramacion.entity';
import {
  ConflictoDeConcurrenciaEnAgendaError,
  FranjaNuevaOcupadaError,
  SolicitudDeReprogramacionDuplicadaError,
  SolicitudYaResueltaError,
} from '../../domain/errors/reprogramaciones.errors';
import {
  CitaParaMover,
  ContextoDeCita,
  CriteriosDePendientes,
  DatosParaRegistrar,
  DatosParaResolver,
  ResultadoDeResolucion,
  SolicitudPendiente,
  SolicitudReprogramacionRepositoryPort,
} from '../../domain/ports/solicitud-reprogramacion.repository.port';
import { MotivoDeReprogramacion } from '../../domain/value-objects/motivo-de-reprogramacion.vo';
import { PoliticaDeReprogramacion } from '../../domain/value-objects/politica-de-reprogramacion';

/**
 * El rechazo del EXCLUDE no llega como un error tipado de Prisma.
 *
 * Igual que en `PrismaCitaRepository`: el conector no modela las violaciones de
 * constraints de exclusion, asi que llegan como `PrismaClientUnknownRequestError`
 * con el texto crudo del motor. La deteccion se hace sobre el SQLSTATE y el
 * nombre del constraint, no sobre `error.code`.
 */
const SQLSTATE_EXCLUSION = '23P01';
const NOMBRE_CONSTRAINT_EXCLUSION = 'excl_citas_doctor_sin_solapamiento';

/**
 * Adaptador de `solicitudes_reprogramacion`.
 *
 * ES EL PRIMER CODIGO QUE TOCA ESTA TABLA. Existe desde la fase 1 —migracion
 * `20261005120100_agenda_reservas`, con sus cuatro CHECK y sus dos indices— y
 * hasta hoy ninguna linea la habia leido ni escrito. La auditoria del 2026-10-05
 * la contaba entre los «cimientos sin cobertura de codigo».
 */
@Injectable()
export class PrismaSolicitudReprogramacionRepository implements SolicitudReprogramacionRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Los cuatro campos que la politica necesita, y ninguno mas.
   *
   * `select` EXPLICITO Y NO LA FILA COMPLETA. No es microoptimizacion: esta
   * consulta la dispara un paciente sobre una cita que **todavia no se ha
   * comprobado que sea suya** —la comprobacion viene justo despues, con el
   * `pacienteId` que sale de aqui—. Traer la fila entera pondria en memoria del
   * proceso el `triajeSesionId`, el `creadoPor` y el tipo de tratamiento de una
   * cita potencialmente ajena, a un `console.log` de distancia de convertirse en
   * una fuga. Se trae lo imprescindible para contestar y decidir.
   */
  async buscarContextoDeCita(citaId: string): Promise<ContextoDeCita | null> {
    const fila = await this.prisma.cita.findUnique({
      where: { id: citaId },
      select: {
        pacienteId: true,
        estado: true,
        fechaHoraInicio: true,
        vecesReprogramada: true,
      },
    });

    if (fila === null) {
      return null;
    }

    return {
      pacienteId: fila.pacienteId,
      // El enum de Prisma y el del dominio tienen los mismos valores; una prueba
      // unitaria vigila que no se separen, igual que con EstadoCita en Citas.
      estado: fila.estado as unknown as EstadoCita,
      inicio: fila.fechaHoraInicio,
      vecesReprogramada: fila.vecesReprogramada,
    };
  }

  /**
   * Inserta el tramite PENDIENTE.
   *
   * NO COMPRUEBA ANTES SI YA HAY UNA PENDIENTE, y la ausencia de ese `SELECT` es
   * la decision de diseno. `idx_solicitud_reprog_una_pendiente` es un indice unico
   * parcial sobre `cita_id WHERE estado = 'PENDIENTE'`; dejar que la insercion
   * falle y traducir la violacion cierra la ventana que un `SELECT` previo deja
   * abierta: dos peticiones simultaneas —un doble clic, un reintento de red—
   * consultarian, ninguna encontraria nada, las dos insertarian, y recepcion
   * coordinaria dos veces el mismo cambio con el odontologo.
   *
   * Es el mismo patron que ya sostiene el no solapamiento (`EXCLUDE`) y el no
   * duplicar un cobro (clave primaria de `claves_idempotencia`): **la garantia la
   * da PostgreSQL**, no un `if` del caso de uso.
   *
   * SOLO SE TRADUCE P2002. Cualquier otro error de Prisma se propaga tal cual: un
   * P2003 —clave foranea— significaria que la cita o el usuario desaparecieron
   * entre las dos consultas, y convertirlo en «ya tiene una solicitud pendiente»
   * seria mentir sobre lo que paso.
   */
  async registrar(
    datos: DatosParaRegistrar,
  ): Promise<SolicitudDeReprogramacion> {
    try {
      const fila = await this.prisma.solicitudReprogramacion.create({
        data: {
          citaId: datos.citaId,
          solicitadoPor: datos.solicitadoPor,
          motivo: datos.motivo.valor,
          // `estado` se omite: el DEFAULT 'PENDIENTE' de la columna lo pone. Si
          // viajara desde aqui, un caso de uso podria crear una solicitud ya
          // APROBADA y saltarse el tramite entero.
        },
        select: {
          id: true,
          citaId: true,
          solicitadoPor: true,
          motivo: true,
          estado: true,
          resueltoPor: true,
          citaNuevaId: true,
          observacion: true,
          creadoEn: true,
          resueltoEn: true,
        },
      });

      return SolicitudDeReprogramacion.reconstituir({
        id: fila.id,
        citaId: fila.citaId,
        solicitadoPor: fila.solicitadoPor,
        motivo: MotivoDeReprogramacion.desdePersistencia(fila.motivo),
        estado: fila.estado as unknown as EstadoSolicitud,
        resueltoPor: fila.resueltoPor ?? undefined,
        citaNuevaId: fila.citaNuevaId ?? undefined,
        observacion: fila.observacion ?? undefined,
        creadoEn: fila.creadoEn,
        resueltoEn: fila.resueltoEn ?? undefined,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new SolicitudDeReprogramacionDuplicadaError();
      }

      throw error;
    }
  }

  /**
   * La bandeja: pendientes, mas antiguas primero.
   *
   * UNA SOLA CONSULTA CON `include`, no una por fila. La bandeja necesita el
   * nombre del paciente y la hora de la cita para ser legible; resolverlo en el
   * cliente serian N+1 peticiones sobre una pantalla que recepcion refresca a
   * menudo.
   *
   * `$transaction` PARA EL TOTAL Y LA PAGINA, igual que el listado de citas: sin
   * ella, una solicitud nueva entre las dos consultas devolveria un `total` que
   * no corresponde a los items servidos, y la paginacion de la bandeja mostraria
   * una pagina fantasma.
   */
  async listarPendientes(
    criterios: CriteriosDePendientes,
  ): Promise<PaginaDe<SolicitudPendiente>> {
    const where = { estado: EstadoSolicitud.PENDIENTE } as const;
    const saltar = (criterios.pagina - 1) * criterios.tamanoPagina;

    const [total, filas] = await this.prisma.$transaction([
      this.prisma.solicitudReprogramacion.count({ where }),
      this.prisma.solicitudReprogramacion.findMany({
        where,
        // ASCENDENTE: lo mas viejo primero. Ver el puerto — una solicitud que
        // envejece es un paciente esperando mientras su cita se acerca.
        orderBy: { creadoEn: 'asc' },
        skip: saltar,
        take: criterios.tamanoPagina,
        select: {
          id: true,
          citaId: true,
          motivo: true,
          creadoEn: true,
          cita: {
            select: {
              doctorId: true,
              fechaHoraInicio: true,
              fechaHoraFin: true,
              estado: true,
              vecesReprogramada: true,
              paciente: { select: { nombreCompleto: true } },
            },
          },
        },
      }),
    ]);

    return {
      items: filas.map((fila) => ({
        id: fila.id,
        citaId: fila.citaId,
        motivo: fila.motivo,
        creadoEn: fila.creadoEn,
        nombrePaciente: fila.cita.paciente.nombreCompleto,
        doctorId: fila.cita.doctorId,
        citaInicio: fila.cita.fechaHoraInicio,
        citaFin: fila.cita.fechaHoraFin,
        citaEstado: fila.cita.estado,
        vecesReprogramada: fila.cita.vecesReprogramada,
      })),
      total,
      pagina: criterios.pagina,
      tamanoPagina: criterios.tamanoPagina,
    };
  }

  /**
   * La cita de un tramite que sigue PENDIENTE.
   *
   * EL FILTRO POR ESTADO VA EN ESTA CONSULTA y no solo en la transaccion. No
   * sustituye a la guarda de `resolver` —entre esta lectura y la escritura cabe
   * otra resolucion— pero evita el caso comun: recepcion abre una solicitud que
   * un compañero ya resolvio y recibe un 404 limpio en vez de recorrer toda la
   * validacion para fallar al final.
   */
  async listarDeResponsable(
    usuarioId: string,
    limite: number,
  ): Promise<SolicitudDeReprogramacion[]> {
    const filas = await this.prisma.solicitudReprogramacion.findMany({
      where: { cita: { paciente: { responsableUsuarioId: usuarioId } } },
      orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
      take: limite,
    });

    return filas.map((fila) =>
      SolicitudDeReprogramacion.reconstituir({
        id: fila.id,
        citaId: fila.citaId,
        solicitadoPor: fila.solicitadoPor,
        motivo: MotivoDeReprogramacion.desdePersistencia(fila.motivo),
        estado: fila.estado as unknown as EstadoSolicitud,
        resueltoPor: fila.resueltoPor ?? undefined,
        citaNuevaId: fila.citaNuevaId ?? undefined,
        observacion: fila.observacion ?? undefined,
        creadoEn: fila.creadoEn,
        resueltoEn: fila.resueltoEn ?? undefined,
      }),
    );
  }

  async buscarSolicitudPendienteDeCita(citaId: string): Promise<string | null> {
    const fila = await this.prisma.solicitudReprogramacion.findFirst({
      where: { citaId, estado: EstadoSolicitud.PENDIENTE },
      select: { id: true },
    });

    return fila?.id ?? null;
  }

  async buscarCitaDeSolicitudPendiente(
    solicitudId: string,
  ): Promise<CitaParaMover | null> {
    const fila = await this.prisma.solicitudReprogramacion.findFirst({
      where: { id: solicitudId, estado: EstadoSolicitud.PENDIENTE },
      select: {
        cita: {
          select: {
            id: true,
            pacienteId: true,
            doctorId: true,
            tipoTratamientoId: true,
            estado: true,
            fechaHoraInicio: true,
            fechaHoraFin: true,
            vecesReprogramada: true,
          },
        },
      },
    });

    if (fila === null) {
      return null;
    }

    return {
      id: fila.cita.id,
      pacienteId: fila.cita.pacienteId,
      doctorId: fila.cita.doctorId,
      tipoTratamientoId: fila.cita.tipoTratamientoId,
      estado: fila.cita.estado as unknown as EstadoCita,
      inicio: fila.cita.fechaHoraInicio,
      fin: fila.cita.fechaHoraFin,
      vecesReprogramada: fila.cita.vecesReprogramada,
    };
  }

  /**
   * Resuelve el tramite en UNA transaccion.
   *
   * ──────────────────────────────────────────────────────────────────────────
   * EL ORDEN DE LAS CUATRO ESCRITURAS ES LA PARTE QUE HAY QUE LEER
   * ──────────────────────────────────────────────────────────────────────────
   *
   * 1. LA SOLICITUD PRIMERO, con `estado: PENDIENTE` en el WHERE de un
   *    `updateMany`. Si afecta a cero filas, otro resolvio antes y se aborta
   *    todo. Es la guarda de concurrencia, y va primera a proposito: si fuera la
   *    ultima, los dos resolutores habrian creado ya dos citas nuevas y el
   *    rollback tendria que deshacer trabajo real en vez de no hacerlo.
   *
   * 2. LA CITA DE ORIGEN A `CANCELADA`, **antes** de crear la sucesora. Es la
   *    sutileza que no se ve hasta que falla: si la franja nueva SOLAPA la vieja
   *    —mover una cita veinte minutos, el caso mas comun del mostrador— el
   *    EXCLUDE rechazaria la insercion de la sucesora **contra su propia cita de
   *    origen**, y recepcion recibiria «esa franja esta ocupada» sobre la cita que
   *    esta moviendo. Al cancelar primero, la de origen deja de contar para el
   *    indice: su predicado excluye CANCELADA.
   *
   *    Lleva tambien `estado IN (AGENDADA, CONFIRMADA)` en el WHERE, por la misma
   *    razon que la guarda de la solicitud: la cita pudo cerrarse mientras el
   *    tramite esperaba.
   *
   * 3. LA SUCESORA, con `cita_origen_id` y el contador incrementado. El
   *    `chk_limite_reprogramaciones` del motor la rechazaria si el contador
   *    pasara de 2 — es la red detras de la politica, no la regla.
   *
   * 4. LA SOLICITUD APUNTA A LA SUCESORA. Va al final porque hasta aqui no existe
   *    el identificador. `chk_cita_nueva_solo_si_aprobada` lo admite porque el
   *    estado ya es APROBADA desde el paso 1, y dentro de la transaccion el
   *    estado intermedio no es observable.
   *
   * NO SE ASIENTA NADA EN EL LEDGER, y la razon larga esta en
   * `reprogramaciones.errors.ts`. En resumen: el dinero no se mueve, se mueve la
   * cita. El asiento original sigue apuntando a la cita de origen y se localiza
   * caminando `cita_origen_id`, que es para lo que la fase 1 creo esa columna.
   */
  async resolver(datos: DatosParaResolver): Promise<ResultadoDeResolucion> {
    const estadoFinal =
      datos.decision.tipo === 'APROBADA'
        ? EstadoSolicitud.APROBADA
        : EstadoSolicitud.RECHAZADA;

    try {
      return await this.prisma.$transaction(async (tx) => {
        const resueltoEn = new Date();

        const marcada = await tx.solicitudReprogramacion.updateMany({
          where: { id: datos.solicitudId, estado: EstadoSolicitud.PENDIENTE },
          data: {
            estado: estadoFinal,
            resueltoPor: datos.resueltoPor,
            resueltoEn,
            observacion: datos.decision.observacion?.valor ?? null,
          },
        });

        if (marcada.count === 0) {
          throw new SolicitudYaResueltaError();
        }

        let citaNuevaId: string | null = null;

        if (datos.decision.tipo === 'APROBADA') {
          const original = await tx.solicitudReprogramacion.findUniqueOrThrow({
            where: { id: datos.solicitudId },
            select: {
              cita: {
                select: {
                  id: true,
                  pacienteId: true,
                  doctorId: true,
                  tipoTratamientoId: true,
                  triajeSesionId: true,
                  vecesReprogramada: true,
                  precioConfirmado: true,
                  adelantoConfirmado: true,
                  pagoConfirmadoEn: true,
                },
              },
            },
          });

          // Serializa las escrituras sobre la agenda de este odontologo: sin
          // esto, dos aprobaciones simultaneas hacia la misma franja se mataban
          // con un deadlock (40P01) una ejecucion de cada dos. La misma clave la
          // toma `POST /citas`, asi que tambien hacen cola entre si. Ver
          // `agenda-concurrente.ts`.
          await bloquearAgendaDelOdontologo(tx, original.cita.doctorId);

          const liberada = await tx.cita.updateMany({
            where: {
              id: original.cita.id,
              estado: {
                in: [EstadoCitaPrisma.AGENDADA, EstadoCitaPrisma.CONFIRMADA],
              },
            },
            // `cancelacion_tardia` NO se marca: RN-09 cuenta como inasistencia la
            // cancelacion con poco margen, y esto no es una cancelacion sino un
            // traslado. Marcarlo penalizaria al paciente por reprogramar.
            data: { estado: EstadoCitaPrisma.CANCELADA },
          });

          if (liberada.count === 0) {
            throw new SolicitudYaResueltaError();
          }

          const sucesora = await tx.cita.create({
            data: {
              pacienteId: original.cita.pacienteId,
              doctorId: original.cita.doctorId,
              tipoTratamientoId: original.cita.tipoTratamientoId,
              // El triaje que origino la cita viaja con ella: la sucesora es la
              // misma atencion en otra hora, no una consulta nueva.
              triajeSesionId: original.cita.triajeSesionId,
              fechaHoraInicio: datos.decision.rangoNuevo.inicio,
              fechaHoraFin: datos.decision.rangoNuevo.fin,
              estado: EstadoCitaPrisma.AGENDADA,
              citaOrigenId: original.cita.id,
              precioConfirmado: original.cita.precioConfirmado,
              adelantoConfirmado: original.cita.adelantoConfirmado,
              pagoConfirmadoEn: original.cita.pagoConfirmadoEn,
              vecesReprogramada: PoliticaDeReprogramacion.vecesDeLaSucesora(
                original.cita.vecesReprogramada,
              ),
              // Quien la crea es recepcion, no el paciente: la firma dice quien
              // ejecuto el traslado, que es lo que RN-12 separa de quien lo pidio.
              creadoPor: datos.resueltoPor,
            },
            select: { id: true },
          });

          citaNuevaId = sucesora.id;

          await tx.solicitudReprogramacion.update({
            where: { id: datos.solicitudId },
            data: { citaNuevaId },
          });
        }

        const fila = await tx.solicitudReprogramacion.findUniqueOrThrow({
          where: { id: datos.solicitudId },
        });

        return {
          solicitud: SolicitudDeReprogramacion.reconstituir({
            id: fila.id,
            citaId: fila.citaId,
            solicitadoPor: fila.solicitadoPor,
            motivo: MotivoDeReprogramacion.desdePersistencia(fila.motivo),
            estado: fila.estado as unknown as EstadoSolicitud,
            resueltoPor: fila.resueltoPor ?? undefined,
            citaNuevaId: fila.citaNuevaId ?? undefined,
            observacion: fila.observacion ?? undefined,
            creadoEn: fila.creadoEn,
            resueltoEn: fila.resueltoEn ?? undefined,
          }),
          citaNuevaId,
        };
      });
    } catch (error) {
      if (PrismaSolicitudReprogramacionRepository.esSolapamiento(error)) {
        throw new FranjaNuevaOcupadaError();
      }

      if (esAbortoPorConcurrencia(error)) {
        throw new ConflictoDeConcurrenciaEnAgendaError();
      }

      throw error;
    }
  }

  /**
   * Reconoce el rechazo del EXCLUDE.
   *
   * Se concatena el mensaje con `meta` porque el conector deja el texto del motor
   * en uno u otro sitio segun la version y el tipo de error. Misma tecnica que
   * `PrismaCitaRepository`, y conviene que sea la misma: si divergieran, una de
   * las dos dejaria de reconocer el rechazo tras una actualizacion del conector y
   * el sintoma seria un 500 en vez de un 409.
   */
  private static esSolapamiento(error: unknown): boolean {
    if (!(error instanceof Error)) {
      return false;
    }

    const conMeta = error as Error & { meta?: unknown };
    const texto = `${error.message} ${JSON.stringify(conMeta.meta ?? '')}`;

    return (
      texto.includes(SQLSTATE_EXCLUSION) &&
      texto.includes(NOMBRE_CONSTRAINT_EXCLUSION)
    );
  }
}
