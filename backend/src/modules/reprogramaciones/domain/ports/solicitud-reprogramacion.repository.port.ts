import { PaginaDe } from '../../../../shared/domain/pagina';
import { RangoHorario } from '../../../citas/domain/value-objects/rango-horario.vo';
import { SolicitudDeReprogramacion } from '../entities/solicitud-de-reprogramacion.entity';
import { MotivoDeReprogramacion } from '../value-objects/motivo-de-reprogramacion.vo';
import { ObservacionDeResolucion } from '../value-objects/observacion-de-resolucion.vo';
import { CitaEvaluable } from '../value-objects/politica-de-reprogramacion';

export const SOLICITUD_REPROGRAMACION_REPOSITORY = Symbol(
  'SOLICITUD_REPROGRAMACION_REPOSITORY',
);

/**
 * Lo que la politica necesita de la cita, MAS de quien es.
 *
 * `pacienteId` viaja aparte de `CitaEvaluable` a proposito: la politica no debe
 * saber de quien es la cita. Decidir si una cita admite reprogramacion y decidir
 * si es tuya son dos preguntas distintas, y mezclarlas haria que el value object
 * tuviera que opinar sobre identidad — que es asunto del caso de uso.
 */
export interface ContextoDeCita extends CitaEvaluable {
  readonly pacienteId: string;
}

export interface DatosParaRegistrar {
  readonly citaId: string;
  readonly solicitadoPor: string;
  readonly motivo: MotivoDeReprogramacion;
}

/**
 * Un tramite pendiente con lo que la bandeja de recepcion necesita mostrar.
 *
 * LLEVA DATOS DE LA CITA Y DEL PACIENTE, no solo la solicitud. Es deliberado: una
 * bandeja que muestre «solicitud 4f3a… sobre cita 9b21…» obliga a recepcion a
 * abrir dos pantallas mas para saber de quien habla. El `JOIN` lo hace el
 * adaptador en una consulta; resolverlo en el cliente serian N+1 peticiones.
 */
export interface SolicitudPendiente {
  readonly id: string;
  readonly citaId: string;
  readonly motivo: string;
  readonly creadoEn: Date;
  /** Nombre del titular del expediente, para que la bandeja sea legible. */
  readonly nombrePaciente: string;
  readonly doctorId: string;
  readonly citaInicio: Date;
  readonly citaFin: Date;
  readonly citaEstado: string;
  /** RN-13: cuantas veces se movio ya. La bandeja avisa si va por la ultima. */
  readonly vecesReprogramada: number;
}

export interface CriteriosDePendientes {
  readonly pagina: number;
  readonly tamanoPagina: number;
}

/**
 * Lo que recepcion decide al resolver.
 *
 * ES UNA UNION DISCRIMINADA y no un objeto con todo opcional, porque las dos
 * decisiones piden datos distintos y excluyentes: aprobar necesita franja y no
 * necesita explicacion; rechazar necesita explicacion y no admite franja. Con un
 * objeto plano de campos opcionales, «rechazada con fecha nueva» seria
 * expresable, y alguien acabaria enviandolo.
 */
export type DecisionDeResolucion =
  | {
      readonly tipo: 'APROBADA';
      /** Franja acordada con el odontologo. La duracion sale de la cita original. */
      readonly rangoNuevo: RangoHorario;
      readonly observacion?: ObservacionDeResolucion;
    }
  | {
      readonly tipo: 'RECHAZADA';
      /** Obligatoria: ver `ObservacionDeResolucion.exigida`. */
      readonly observacion: ObservacionDeResolucion;
    };

export interface DatosParaResolver {
  readonly solicitudId: string;
  readonly resueltoPor: string;
  readonly decision: DecisionDeResolucion;
}

/**
 * Lo que una cita aporta cuando hay que decidir si se puede mover.
 *
 * Es `ContextoDeCita` mas lo que se necesita para CONSTRUIR la sucesora: el
 * doctor, el tratamiento y la duracion original.
 */
export interface CitaParaMover extends ContextoDeCita {
  readonly id: string;
  readonly doctorId: string;
  readonly tipoTratamientoId: string;
  readonly fin: Date;
}

export interface ResultadoDeResolucion {
  readonly solicitud: SolicitudDeReprogramacion;
  /** La cita creada al aprobar. `null` si se rechazo. */
  readonly citaNuevaId: string | null;
}

/**
 * Persistencia del tramite de reprogramacion (RN-12, RN-13).
 *
 * ESTE MODULO CONSULTA `citas` POR SU PROPIO PUERTO, Y NO POR EL DE CITAS. Es la
 * doctrina que el proyecto ya aplica —«lo que se acopla es una pregunta, no un
 * modulo»— pero aqui hay una razon concreta ademas de la doctrina: la entidad
 * `Cita` del modulo de Citas **no lleva `vecesReprogramada`**. Esa columna existe
 * desde la fase 1 y ningun codigo la habia leido nunca; pedirle a
 * `CitaRepositoryPort` que la devolviera obligaria a ampliar la entidad, su
 * mapeador y su respuesta HTTP de un modulo que no necesita el dato para nada.
 *
 * Asi que lo que se acopla es la pregunta exacta que la politica tiene que
 * contestar.
 */
export interface SolicitudReprogramacionRepositoryPort {
  /**
   * Devuelve lo necesario para evaluar la politica, o `null` si la cita no existe.
   *
   * NULL NO ES UN ERROR AQUI. Lo convierte en 404 el caso de uso, que es tambien
   * quien decide que una cita de otro paciente se responda igual que una
   * inexistente. El adaptador no sabe quien pregunta.
   */
  buscarContextoDeCita(citaId: string): Promise<ContextoDeCita | null>;

  /**
   * Inserta el tramite en estado PENDIENTE.
   *
   * @throws SolicitudDeReprogramacionDuplicadaError si ya hay una pendiente para
   *   esa cita. La deteccion es la violacion de `idx_solicitud_reprog_una_pendiente`
   *   —indice unico parcial—, no un SELECT previo: comprobar antes dejaria la
   *   ventana de carrera que el indice existe para cerrar.
   */
  registrar(datos: DatosParaRegistrar): Promise<SolicitudDeReprogramacion>;

  /**
   * La bandeja de recepcion: solo PENDIENTE, mas antiguas primero.
   *
   * EL ORDEN ES PARTE DEL CONTRATO Y NO UNA PREFERENCIA. Una bandeja que muestre
   * las nuevas primero deja las viejas al fondo, y un tramite de reprogramacion
   * que envejece es un paciente esperando una llamada mientras su cita se acerca
   * — justo lo que lo convierte en irresoluble por el plazo. `creado_en ASC`
   * aprovecha `idx_solicitud_reprog_pendientes`, que la fase 1 creo con ese
   * mismo orden.
   */
  listarPendientes(
    criterios: CriteriosDePendientes,
  ): Promise<PaginaDe<SolicitudPendiente>>;

  /**
   * Devuelve la cita del tramite con lo necesario para moverla, o `null`.
   *
   * Se consulta POR LA SOLICITUD y no por la cita, porque es lo que recepcion
   * tiene en la mano: el identificador del tramite. Devolver `null` cubre dos
   * casos que el caso de uso distingue: que la solicitud no exista y que ya no
   * este pendiente.
   */
  buscarCitaDeSolicitudPendiente(
    solicitudId: string,
  ): Promise<CitaParaMover | null>;

  /**
   * El id de la solicitud PENDIENTE de una cita, o `null`. Nunca hay mas de una:
   * lo garantiza el indice unico parcial `idx_solicitud_reprog_una_pendiente`.
   * Existe para la ruta `POST /citas/:id/reprogramar/resolver`, que identifica
   * el tramite por su cita.
   */
  buscarSolicitudPendienteDeCita(citaId: string): Promise<string | null>;

  /**
   * Las solicitudes sobre citas de los pacientes A CARGO de este usuario
   * (`pacientes.responsable_usuario_id`), mas recientes primero. Es la vista del
   * portal: un tutor ve las de sus menores, un adulto las suyas, nadie las de
   * otro. El filtro de pertenencia va en el WHERE, no despues.
   */
  listarDeResponsable(
    usuarioId: string,
    limite: number,
  ): Promise<SolicitudDeReprogramacion[]>;

  /**
   * Resuelve el tramite. TODO o NADA.
   *
   * ES UNA SOLA TRANSACCION y la lista de escrituras importa en este orden:
   *
   *   1. La solicitud pasa de PENDIENTE a su estado final, con
   *      `estado = 'PENDIENTE'` en el propio WHERE. Cero filas afectadas
   *      significa que otro resolvio primero.
   *   2. Si se aprueba: la cita de origen pasa a CANCELADA. **Antes** de crear la
   *      sucesora, porque si la franja nueva solapara la vieja —mover una cita
   *      veinte minutos— el EXCLUDE rechazaria la insercion contra su propia cita
   *      de origen.
   *   3. Se crea la sucesora con `cita_origen_id` y el contador incrementado.
   *   4. La solicitud apunta a la sucesora en `cita_nueva_id`.
   *
   * @throws SolicitudYaResueltaError si otro se adelanto.
   * @throws FranjaNuevaOcupadaError si el EXCLUDE rechaza la franja nueva.
   */
  resolver(datos: DatosParaResolver): Promise<ResultadoDeResolucion>;
}
