import { PaginaDe } from '../../../shared/domain/pagina';
import {
  EstadoSolicitud,
  SolicitudDeReprogramacion,
} from '../domain/entities/solicitud-de-reprogramacion.entity';
import { SolicitudPendiente } from '../domain/ports/solicitud-reprogramacion.repository.port';

/**
 * Forma con la que un tramite de reprogramacion sale por HTTP.
 *
 * NO LLEVA `solicitadoPor`, y la omision es deliberada: el unico que puede leer
 * esta respuesta es quien acaba de crear la solicitud, asi que devolverle su
 * propio `usuarioId` no le aporta nada y pone un identificador interno en una
 * respuesta que puede acabar en el almacenamiento del navegador o en un log de
 * red. El dia que exista la bandeja de recepcion, esa pantalla necesitara saber
 * quien pidio — y sera otra respuesta, con su propia decision.
 *
 * TAMPOCO LLEVA `observacion` NI `resueltoPor`. Una solicitud recien creada esta
 * PENDIENTE y por `chk_resolucion_coherente` los tres campos de resolucion son
 * NULL por construccion. Exponer tres nulos fijos invita a que el cliente
 * programe contra ellos.
 *
 * `citaNuevaId` SI VIAJA, aunque hoy sea siempre null por el mismo CHECK. Es la
 * excepcion porque es el dato que el portal del paciente mirara para saber si su
 * tramite ya produjo una cita: cuando exista la aprobacion, el mismo contrato
 * sirve sin cambiar.
 */
export interface SolicitudReprogramacionRespuesta {
  readonly id: string;
  readonly citaId: string;
  readonly motivo: string;
  readonly estado: EstadoSolicitud;
  /** Cita creada al aprobar. `null` mientras el tramite siga abierto. */
  readonly citaNuevaId: string | null;
  readonly creadoEn: string;
}

export const aSolicitudReprogramacionRespuesta = (
  solicitud: SolicitudDeReprogramacion,
): SolicitudReprogramacionRespuesta => ({
  id: solicitud.id,
  citaId: solicitud.citaId,
  motivo: solicitud.motivo.valor,
  estado: solicitud.estado,
  citaNuevaId: solicitud.citaNuevaId ?? null,
  creadoEn: solicitud.creadoEn.toISOString(),
});

/**
 * Una fila de la bandeja de recepcion.
 *
 * LLEVA MAS QUE LA RESPUESTA DEL PACIENTE, y la diferencia es de audiencia, no de
 * generosidad. Al paciente se le devuelve su propio tramite, que el ya conoce; a
 * recepcion hay que decirle de quien es, a que hora era y cuantas veces se movio
 * ya, porque es lo que necesita para llamar al odontologo con la informacion
 * completa. Dos audiencias, dos contratos.
 *
 * `vecesReprogramada` VIAJA A PROPOSITO aunque la interfaz pudiera deducirlo: es
 * lo que permite que la bandeja avise «esta es la ultima que admite» antes de que
 * recepcion prometa nada al paciente. Sin ese dato, el limite de RN-13 solo se
 * descubre al intentar aprobar la tercera.
 *
 * NO LLEVA `solicitadoPor`. La fila dice de quien es la CITA —que es lo
 * accionable— y quien pulso el boton es un identificador de usuario que la
 * pantalla no usa; para el caso del tutor de RN-19 seran personas distintas y
 * entonces hara falta, con su propia decision.
 */
/**
 * Una solicitud vista por el paciente en su portal: la de siempre mas el
 * desenlace —la explicacion de recepcion y cuando se resolvio—, que es lo que
 * el paciente necesita para saber si su cambio se hizo y por que no.
 */
export interface MiSolicitudRespuesta extends SolicitudReprogramacionRespuesta {
  readonly observacion: string | null;
  readonly resueltoEn: string | null;
}

export const aMiSolicitudRespuesta = (
  solicitud: SolicitudDeReprogramacion,
): MiSolicitudRespuesta => ({
  ...aSolicitudReprogramacionRespuesta(solicitud),
  observacion: solicitud.observacion ?? null,
  resueltoEn: solicitud.resueltoEn?.toISOString() ?? null,
});

export interface SolicitudPendienteRespuesta {
  readonly id: string;
  readonly citaId: string;
  readonly motivo: string;
  readonly solicitadaEn: string;
  readonly nombrePaciente: string;
  readonly doctorId: string;
  readonly citaInicio: string;
  readonly citaFin: string;
  readonly citaEstado: string;
  /** RN-13: cuantas veces se movio ya. El tope es 2. */
  readonly vecesReprogramada: number;
  /** Derivado, para que la pantalla no replique el tope. */
  readonly admiteOtraReprogramacion: boolean;
}

export interface PaginaRespuesta<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly pagina: number;
  readonly tamanoPagina: number;
  /** Calculado aqui para que el cliente no replique la division. */
  readonly totalPaginas: number;
}

export const aSolicitudPendienteRespuesta = (
  pendiente: SolicitudPendiente,
  maximoReprogramaciones: number,
): SolicitudPendienteRespuesta => ({
  id: pendiente.id,
  citaId: pendiente.citaId,
  motivo: pendiente.motivo,
  solicitadaEn: pendiente.creadoEn.toISOString(),
  nombrePaciente: pendiente.nombrePaciente,
  doctorId: pendiente.doctorId,
  citaInicio: pendiente.citaInicio.toISOString(),
  citaFin: pendiente.citaFin.toISOString(),
  citaEstado: pendiente.citaEstado,
  vecesReprogramada: pendiente.vecesReprogramada,
  /*
    EL TOPE SE RECIBE, NO SE ESCRIBE AQUI. Si fuera un `< 2` literal, el dia que
    RN-13 cambiara habria dos sitios que decidieran el limite y la bandeja seguiria
    avisando con el numero viejo. Viene del value object.
  */
  admiteOtraReprogramacion:
    pendiente.vecesReprogramada < maximoReprogramaciones,
});

export const aPaginaDePendientes = (
  pagina: PaginaDe<SolicitudPendiente>,
  maximoReprogramaciones: number,
): PaginaRespuesta<SolicitudPendienteRespuesta> => ({
  items: pagina.items.map((item) =>
    aSolicitudPendienteRespuesta(item, maximoReprogramaciones),
  ),
  total: pagina.total,
  pagina: pagina.pagina,
  tamanoPagina: pagina.tamanoPagina,
  totalPaginas:
    pagina.tamanoPagina > 0
      ? Math.ceil(pagina.total / pagina.tamanoPagina)
      : 0,
});

/**
 * Lo que recepcion recibe al resolver.
 *
 * `citaNuevaId` ES EL DATO QUE IMPORTA de una aprobacion: es la cita que acaba de
 * existir, y lo siguiente que hace la pantalla es llevar a recepcion a la agenda
 * de ese dia para comprobar como quedo. En un rechazo es `null`, y la ausencia
 * dice lo mismo que el estado.
 */
export interface ResolucionRespuesta {
  readonly solicitud: SolicitudReprogramacionRespuesta;
  readonly citaNuevaId: string | null;
}
