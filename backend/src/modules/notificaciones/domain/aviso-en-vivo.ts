/** Nombre del evento interno (`@nestjs/event-emitter`) que alimenta la campanita. */
export const EVENTO_NOTIFICACION_CREADA = 'notificacion.creada';

/**
 * A quien va un aviso en vivo.
 *
 *   - `rol`: a TODA la recepcion conectada. Una reserva nueva no es de un
 *     recepcionista concreto: la cobra quien este en caja.
 *   - `usuarioId`: a UNA cuenta, la del responsable del paciente (RN-21). El
 *     tutor de un menor recibe los avisos de las citas de su dependiente.
 */
export type DestinoEnVivo =
  { readonly rol: 'RECEPCIONISTA' } | { readonly usuarioId: string };

/**
 * Lo que llega a la cuenta destinataria. Los avisos administrativos no incluyen
 * contenido clínico. PRETRIAJE_ADJUNTO lleva una vista previa exclusivamente
 * para el odontólogo asignado, nunca se difunde por rol de recepción.
 */
export interface AvisoEnVivo {
  readonly id: string;
  readonly tipo: string;
  readonly titulo: string;
  readonly mensaje: string;
  readonly citaId: string | null;
  /** ISO 8601. */
  readonly creadoEn: string;
}

export interface NotificacionCreada {
  readonly destino: DestinoEnVivo;
  readonly aviso: AvisoEnVivo;
}
