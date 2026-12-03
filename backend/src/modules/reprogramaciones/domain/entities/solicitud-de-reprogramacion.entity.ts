import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import { MotivoDeReprogramacion } from '../value-objects/motivo-de-reprogramacion.vo';

/**
 * Estado del tramite. Refleja el enum `estado_solicitud_reprogramacion`.
 *
 * Declarado aqui y no importado de `@prisma/client` por la misma razon que
 * `EstadoCita`: el dominio no conoce Prisma. Una prueba vigila que los dos enums
 * no se separen.
 */
export enum EstadoSolicitud {
  PENDIENTE = 'PENDIENTE',
  APROBADA = 'APROBADA',
  RECHAZADA = 'RECHAZADA',
}

export interface DatosDeSolicitud {
  readonly id: string;
  readonly citaId: string;
  readonly solicitadoPor: string;
  readonly motivo: MotivoDeReprogramacion;
  readonly estado: EstadoSolicitud;
  readonly resueltoPor?: string;
  readonly citaNuevaId?: string;
  readonly observacion?: string;
  readonly creadoEn: Date;
  readonly resueltoEn?: Date;
}

/**
 * El tramite de reprogramacion: la fila donde la peticion del paciente espera a
 * que recepcion la resuelva (RN-12).
 *
 * POR QUE EXISTE UNA FILA Y NO UNA LLAMADA. RN-12 separa dos actos de personas
 * distintas en momentos distintos: el paciente SOLICITA en linea, recepcion
 * coordina con el odontologo y EJECUTA. Entre los dos hay un hueco temporal, y
 * algo tiene que ocuparlo. Sin esta tabla, la solicitud seria una llamada
 * telefonica sin rastro — y la trazabilidad es lo que la regla pide
 * explicitamente, no un extra.
 *
 * ESTA ENTIDAD NO MUEVE LA CITA, y esa es la forma del modelo, no una limitacion
 * de esta fase. La tabla no tiene columna para la franja deseada: el paciente no
 * propone un horario, expone un motivo. Cuando recepcion aprueba, se crea una
 * cita NUEVA y la fila la apunta en `cita_nueva_id`, de modo que la cadena
 * —`citas.cita_origen_id`— permite seguir el traslado del adelanto por los dos
 * saltos que RN-13 permite sin recalcularlo.
 *
 * Esto tiene una consecuencia practica que conviene leer antes de ampliar el
 * modulo: **solicitar no libera la franja**. La cita original sigue ocupando la
 * agenda hasta que alguien la resuelva. Liberarla al solicitar seria perder el
 * horario del paciente a cambio de nada — si recepcion no encuentra alternativa,
 * se habria quedado sin la cita que tenia.
 *
 * INMUTABLE, como el resto del dominio. Resolver un tramite devolvera una
 * instancia nueva; ese caso de uso es de recepcion y no existe todavia.
 */
export class SolicitudDeReprogramacion {
  private static readonly PATRON_UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

  readonly id: string;
  readonly citaId: string;
  readonly solicitadoPor: string;
  readonly motivo: MotivoDeReprogramacion;
  readonly estado: EstadoSolicitud;
  readonly resueltoPor?: string;
  readonly citaNuevaId?: string;
  readonly observacion?: string;
  readonly creadoEn: Date;
  readonly resueltoEn?: Date;

  private constructor(datos: DatosDeSolicitud) {
    this.id = datos.id;
    this.citaId = datos.citaId;
    this.solicitadoPor = datos.solicitadoPor;
    this.motivo = datos.motivo;
    this.estado = datos.estado;
    this.resueltoPor = datos.resueltoPor;
    this.citaNuevaId = datos.citaNuevaId;
    this.observacion = datos.observacion;
    this.creadoEn = datos.creadoEn;
    this.resueltoEn = datos.resueltoEn;
  }

  /**
   * Valida e instancia. Replica en codigo los CHECK de la tabla.
   *
   * `chk_resolucion_coherente` SE COMPRUEBA AQUI TAMBIEN, y no por desconfianza
   * del motor: porque una violacion de CHECK llega al cliente como 500 y sin
   * pista. Que el dominio lo rechace primero convierte el mismo error en algo
   * legible para quien escribe el codigo que lo provoco.
   */
  static crear(datos: DatosDeSolicitud): SolicitudDeReprogramacion {
    SolicitudDeReprogramacion.exigirUuid(datos.id, 'id');
    SolicitudDeReprogramacion.exigirUuid(datos.citaId, 'citaId');
    SolicitudDeReprogramacion.exigirUuid(datos.solicitadoPor, 'solicitadoPor');

    const resuelta = datos.estado !== EstadoSolicitud.PENDIENTE;
    const tieneRastroDeResolucion =
      datos.resueltoPor !== undefined && datos.resueltoEn !== undefined;
    const sinRastroDeResolucion =
      datos.resueltoPor === undefined && datos.resueltoEn === undefined;

    if (resuelta && !tieneRastroDeResolucion) {
      throw new ValorInvalidoError(
        'Una solicitud resuelta necesita quien la resolvio y cuando (chk_resolucion_coherente)',
      );
    }

    if (!resuelta && !sinRastroDeResolucion) {
      throw new ValorInvalidoError(
        'Una solicitud pendiente no puede llevar rastro de resolucion (chk_resolucion_coherente)',
      );
    }

    // chk_cita_nueva_solo_si_aprobada: una solicitud rechazada con cita nueva
    // apuntada seria un horario ocupado por un tramite que se denego.
    if (
      datos.citaNuevaId !== undefined &&
      datos.estado !== EstadoSolicitud.APROBADA
    ) {
      throw new ValorInvalidoError(
        'Solo una solicitud aprobada puede apuntar a una cita nueva (chk_cita_nueva_solo_si_aprobada)',
      );
    }

    // chk_cita_nueva_distinta
    if (
      datos.citaNuevaId !== undefined &&
      datos.citaNuevaId === datos.citaId
    ) {
      throw new ValorInvalidoError(
        'La cita nueva no puede ser la misma que se reprograma (chk_cita_nueva_distinta)',
      );
    }

    return new SolicitudDeReprogramacion(datos);
  }

  /** Mapea una fila existente. NO valida: la fila ya paso por los CHECK. */
  static reconstituir(datos: DatosDeSolicitud): SolicitudDeReprogramacion {
    return new SolicitudDeReprogramacion(datos);
  }

  get estaPendiente(): boolean {
    return this.estado === EstadoSolicitud.PENDIENTE;
  }

  private static exigirUuid(valor: string, campo: string): void {
    if (!SolicitudDeReprogramacion.PATRON_UUID.test(valor)) {
      throw new ValorInvalidoError(`${campo} debe ser un UUID valido`);
    }
  }
}
