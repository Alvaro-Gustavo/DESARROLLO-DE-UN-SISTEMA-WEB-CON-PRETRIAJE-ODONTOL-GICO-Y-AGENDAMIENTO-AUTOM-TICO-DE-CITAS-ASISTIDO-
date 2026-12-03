/**
 * Puerto para AVISAR por correo de algo que le paso a una cita.
 *
 * LO USAN LOS CASOS DE USO DE CITAS Y REPROGRAMACIONES, y no saben nada de
 * correo: dicen QUE paso y a que cita. Quien es el destinatario, que direccion
 * tiene, que plantilla toca y cuando se envia lo decide el modulo de
 * notificaciones. Por eso vive en `shared`: es el contrato entre dominios.
 *
 * `encolar` NO LANZA NUNCA, y es la decision importante. El aviso es una
 * consecuencia de la operacion, no parte de ella: una reserva ya escrita no debe
 * devolver 500 porque fallo la escritura de su correo. El adaptador registra el
 * fallo y sigue. Devuelve una promesa para que las pruebas puedan esperarla,
 * pero ninguna ruta de exito depende de su resultado.
 */

export const NOTIFICADOR_PORT = Symbol('NOTIFICADOR_PORT');

export const TipoDeAviso = {
  /** Al paciente: reservo por el portal y tiene que pagar el adelanto. */
  RESERVA_REGISTRADA: 'RESERVA_REGISTRADA',
  /** Al paciente: recepcion verifico el QR y la cita quedo firme. */
  PAGO_CONFIRMADO: 'PAGO_CONFIRMADO',
  /** Al odontologo titular: un paciente pidio mover la cita. */
  REPROGRAMACION_SOLICITADA: 'REPROGRAMACION_SOLICITADA',
  /** Al paciente: la solicitud se aprobo; `citaId` es la cita NUEVA. */
  REPROGRAMACION_APLICADA: 'REPROGRAMACION_APLICADA',
  /** Al paciente: la solicitud se rechazo; la cita sigue como estaba. */
  REPROGRAMACION_RECHAZADA: 'REPROGRAMACION_RECHAZADA',
  /**
   * Al paciente: su cita es manana. No lo encola ningun caso de uso por este
   * puerto sino el cron de recordatorios, en bloque (`encolarRecordatorios`).
   */
  RECORDATORIO_CITA: 'RECORDATORIO_CITA',

  /*
    SOLO EN LA APP (campanita), sin correo: no tienen plantilla ni valor en el
    enum `tipo_notificacion` de la cola de correos. Los decide
    `AvisosEnAppService`, que reparte cada uno entre paciente y recepcion.
  */
  /** Recepcion u odontologo agendaron una cita al paciente. */
  CITA_AGENDADA: 'CITA_AGENDADA',
  /** El paciente dice que ya pago el adelanto: recepcion debe verificarlo. */
  PAGO_DECLARADO: 'PAGO_DECLARADO',
  /** Cambios de estado hechos por el consultorio (`PATCH /citas/:id/estado`). */
  CITA_CONFIRMADA: 'CITA_CONFIRMADA',
  CITA_CANCELADA: 'CITA_CANCELADA',
  LLEGADA_REGISTRADA: 'LLEGADA_REGISTRADA',
  ATENCION_INICIADA: 'ATENCION_INICIADA',
  ATENCION_COMPLETADA: 'ATENCION_COMPLETADA',
  NO_ASISTIO: 'NO_ASISTIO',
} as const;

export type TipoDeAviso = (typeof TipoDeAviso)[keyof typeof TipoDeAviso];

/**
 * Los que tienen plantilla de CORREO y valor en el enum `tipo_notificacion`.
 * La cola de correos solo acepta estos; el resto vive solo en la campanita.
 */
export type TipoConCorreo =
  | typeof TipoDeAviso.RESERVA_REGISTRADA
  | typeof TipoDeAviso.PAGO_CONFIRMADO
  | typeof TipoDeAviso.REPROGRAMACION_SOLICITADA
  | typeof TipoDeAviso.REPROGRAMACION_APLICADA
  | typeof TipoDeAviso.REPROGRAMACION_RECHAZADA
  | typeof TipoDeAviso.RECORDATORIO_CITA;

const TIPOS_CON_CORREO: ReadonlySet<string> = new Set<TipoConCorreo>([
  TipoDeAviso.RESERVA_REGISTRADA,
  TipoDeAviso.PAGO_CONFIRMADO,
  TipoDeAviso.REPROGRAMACION_SOLICITADA,
  TipoDeAviso.REPROGRAMACION_APLICADA,
  TipoDeAviso.REPROGRAMACION_RECHAZADA,
  TipoDeAviso.RECORDATORIO_CITA,
]);

export const tieneCorreo = (tipo: TipoDeAviso): tipo is TipoConCorreo =>
  TIPOS_CON_CORREO.has(tipo);

export interface AvisoDeCita {
  readonly tipo: TipoDeAviso;
  readonly citaId: string;
  /**
   * Rol de quien provoco el hecho, si importa para redactarlo («confirmada por
   * el odontologo»). Opcional: los avisos de siempre no lo necesitan.
   */
  readonly actorRol?: string;
}

export interface NotificadorPort {
  encolar(aviso: AvisoDeCita): Promise<void>;
}
