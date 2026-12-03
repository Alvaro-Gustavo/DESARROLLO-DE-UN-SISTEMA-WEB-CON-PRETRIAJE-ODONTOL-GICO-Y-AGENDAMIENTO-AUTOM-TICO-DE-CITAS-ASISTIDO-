import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import { TransicionDeEstadoInvalidaError } from '../errors/citas.errors';
import {
  EstadoCita,
  esTransicionValida,
  ocupaAgenda,
} from '../value-objects/estado-cita.vo';
import { RangoHorario } from '../value-objects/rango-horario.vo';

export interface CitaProps {
  readonly id: string;
  readonly pacienteId: string;
  readonly doctorId: string;
  readonly tipoTratamientoId: string;
  /** Sesion de triaje que la origino, si la hubo. El vinculo vive aqui —no en
   *  triaje_sesiones— para que la prediccion siga siendo inmutable. */
  readonly triajeSesionId?: string;
  readonly rango: RangoHorario;
  readonly estado: EstadoCita;
  /**
   * RN-05: hasta cuando se retiene la franja sin pago confirmado.
   *
   * Solo lo lleva una cita RESERVADA —`chk_reservada_con_vencimiento` lo exige en
   * el motor— y NO se limpia al confirmarse el pago: deja constancia de hasta
   * cuando estuvo retenida, que es el dato con el que se calibra el plazo.
   */
  readonly reservaExpiraEn?: Date;
  /** Usuario que la agendo. Trazabilidad: quien ocupo esta franja. */
  readonly creadoPor: string;
  readonly creadoEn: Date;
}

/**
 * Datos para agendar una cita.
 *
 * Sin `id` ni `creadoEn`: los decide la base —gen_random_uuid() y DEFAULT now()—.
 * `creadoPor` SI viaja, porque lo decide la aplicacion a partir del token.
 *
 * `estado` Y `reservaExpiraEn` SE AÑADIERON EN LA FASE 4 y van juntos a
 * proposito. Antes el estado lo ponia siempre el DEFAULT 'AGENDADA' de la
 * columna, que valia mientras solo recepcion agendaba. Con el autoservicio del
 * paciente hay dos puntos de entrada con estado inicial distinto: recepcion crea
 * una cita AGENDADA y el paciente una RESERVADA pendiente de pago (RN-05).
 *
 * Los dos campos son opcionales pero NO independientes: el motor exige que una
 * RESERVADA lleve vencimiento (`chk_reservada_con_vencimiento`), porque una
 * retencion sin plazo seria perpetua y el barrido no la encontraria nunca. Quien
 * construye estos datos tiene que respetarlo; si no, el INSERT falla con 23514 en
 * vez de crear una fila invalida.
 */
export interface DatosNuevaCita {
  readonly pacienteId: string;
  readonly doctorId: string;
  readonly tipoTratamientoId: string;
  /**
   * Sesion de triaje que origino la cita, si la hubo (Modulo 6, funcion 1).
   *
   * Opcional, y esa opcionalidad es lo que hace evaluable al clasificador: si
   * fuera obligatorio, toda cita quedaria enlazada por construccion y la tasa de
   * aceptacion seria del 100% por definicion.
   */
  readonly triajeSesionId?: string;
  readonly rango: RangoHorario;
  readonly creadoPor: string;
  /** Omitido deja actuar al DEFAULT 'AGENDADA' de la columna. */
  readonly estado?: EstadoCita;
  /** Obligatorio si `estado` es RESERVADA; prohibido en cualquier otro caso. */
  readonly reservaExpiraEn?: Date;
}

/**
 * Entidad de dominio Cita.
 *
 * TypeScript puro: sin decoradores de Nest, sin tipos de Prisma, sin HTTP.
 *
 * Es el agregado central de la agenda y el unico del sistema cuya invariante
 * principal —que un doctor no atienda a dos pacientes a la vez— NO puede
 * garantizarse aqui. Esa la sostiene el EXCLUDE de PostgreSQL, porque depende
 * del estado de OTRAS filas y sigue siendo cierta con peticiones concurrentes.
 * Lo que si vive en esta clase es todo lo que depende solo de la propia cita:
 * el rango horario y la maquina de estados.
 *
 * Inmutable, como sus hermanas: cambiar de estado devuelve una instancia nueva.
 * Constructor privado con `crear` (valida) y `reconstituir` (mapea sin
 * revalidar), igual que Doctor y Recepcionista.
 */
export class Cita {
  private static readonly PATRON_UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

  readonly id: string;
  readonly pacienteId: string;
  readonly doctorId: string;
  readonly tipoTratamientoId: string;
  /** Sesion de triaje que la origino, si la hubo. Ausente si se agendo sin triaje. */
  readonly triajeSesionId?: string;
  readonly rango: RangoHorario;
  readonly estado: EstadoCita;
  /** RN-05. Presente solo mientras la franja estuvo o esta retenida. */
  readonly reservaExpiraEn?: Date;
  readonly creadoPor: string;
  readonly creadoEn: Date;

  private constructor(props: CitaProps) {
    this.id = props.id;
    this.pacienteId = props.pacienteId;
    this.doctorId = props.doctorId;
    this.tipoTratamientoId = props.tipoTratamientoId;
    this.triajeSesionId = props.triajeSesionId;
    this.rango = props.rango;
    this.estado = props.estado;
    this.reservaExpiraEn = props.reservaExpiraEn;
    this.creadoPor = props.creadoPor;
    this.creadoEn = props.creadoEn;
  }

  /**
   * Unica via para construir una Cita validada.
   *
   * El rango lo garantiza su value object. Aqui se comprueban los cuatro
   * identificadores, que son primitivos sin VO propio: un UUID con basura no
   * falla al construir el objeto, falla mucho despues como violacion de FK, con
   * un error opaco del motor y una transaccion ya abierta.
   */
  static crear(props: CitaProps): Cita {
    const identificadores: ReadonlyArray<[string, string]> = [
      ['identificador de la cita', props.id],
      ['paciente', props.pacienteId],
      ['doctor', props.doctorId],
      ['tipo de tratamiento', props.tipoTratamientoId],
      ['usuario que agenda', props.creadoPor],
    ];

    for (const [nombre, valor] of identificadores) {
      if (!Cita.PATRON_UUID.test(valor)) {
        throw new ValorInvalidoError(`El ${nombre} no es un UUID valido`);
      }
    }

    if (Number.isNaN(props.creadoEn.getTime())) {
      throw new ValorInvalidoError('La fecha de creacion de la cita no es valida');
    }

    return new Cita(props);
  }

  /** Mapea una fila existente. NO valida. Solo la usa el adaptador. */
  static reconstituir(props: CitaProps): Cita {
    return new Cita(props);
  }

  /**
   * Avanza el estado respetando la maquina de transiciones.
   *
   * Devuelve una instancia nueva; no muta. Lanza
   * TransicionDeEstadoInvalidaError si el salto no esta permitido — ver la
   * justificacion en estado-cita.vo.ts: pasar de AGENDADA a COMPLETADA
   * registraria como atendido a un paciente que nunca llego.
   */
  cambiarEstado(nuevo: EstadoCita): Cita {
    if (nuevo === this.estado) {
      // Reenviar el estado actual no es un error del cliente ni un cambio: se
      // devuelve la misma cita para que la operacion sea idempotente.
      return this;
    }
    if (!esTransicionValida(this.estado, nuevo)) {
      throw new TransicionDeEstadoInvalidaError(this.estado, nuevo);
    }

    return new Cita({ ...this.props(), estado: nuevo });
  }

  /** Atajo de `cambiarEstado(CANCELADA)`, que es la transicion mas frecuente. */
  cancelar(): Cita {
    return this.cambiarEstado(EstadoCita.CANCELADA);
  }

  /**
   * ¿Sigue ocupando la franja del doctor?
   *
   * Refleja el `WHERE (estado <> 'CANCELADA')` del EXCLUDE: solo cancelar
   * libera el hueco. Una cita COMPLETADA o NO_ASISTIO lo sigue ocupando, porque
   * consumio igualmente la agenda.
   */
  ocupaAgenda(): boolean {
    return ocupaAgenda(this.estado);
  }

  esDelDoctor(doctorId: string): boolean {
    return this.doctorId === doctorId;
  }

  esDelPaciente(pacienteId: string): boolean {
    return this.pacienteId === pacienteId;
  }

  private props(): CitaProps {
    return {
      id: this.id,
      pacienteId: this.pacienteId,
      doctorId: this.doctorId,
      tipoTratamientoId: this.tipoTratamientoId,
      triajeSesionId: this.triajeSesionId,
      rango: this.rango,
      estado: this.estado,
      /*
        SE ARRASTRA EN CADA TRANSICION, y la omision anterior era un fallo real.

        Hasta la confirmacion de pago ninguna transicion pasaba por aqui con una
        cita que llevara plazo: el barrido usa `updateMany` y no construye
        entidades. En cuanto `RESERVADA -> AGENDADA` empezo a pasar por
        `cambiarEstado`, dejarlo fuera habria borrado el plazo justo al
        confirmarse el pago — exactamente lo contrario de lo que promete
        `reservaExpiraEn`, que existe para dejar constancia de hasta cuando
        estuvo retenida la franja.
      */
      reservaExpiraEn: this.reservaExpiraEn,
      creadoPor: this.creadoPor,
      creadoEn: this.creadoEn,
    };
  }
}
