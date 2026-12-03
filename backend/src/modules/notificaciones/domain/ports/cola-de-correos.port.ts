import { TipoConCorreo } from '../../../../shared/domain/ports/notificador.port';

export const COLA_DE_CORREOS = Symbol('COLA_DE_CORREOS');

/**
 * Lo que una plantilla necesita saber de una cita. SIN NADA CLINICO: el
 * tratamiento por su nombre de catalogo, y el profesional por como se presenta.
 */
export interface DatosDeAviso {
  readonly destino: { readonly email: string; readonly nombre: string };
  readonly pacienteNombre: string;
  readonly profesional: string;
  readonly tratamiento: string;
  readonly inicio: Date;
  readonly fin: Date;
  /** Solo en una reserva: hasta cuando se sostiene sin pagar. */
  readonly reservaExpiraEn: Date | null;
  /** El adelanto del 30 % en cadena decimal ('240.00'). */
  readonly adelanto: string;
  /** Ruta absoluta de la imagen del QR de cobro vigente, si hay. */
  readonly qrArchivo: string | null;
}

export interface CorreoPendiente {
  readonly id: string;
  readonly tipo: TipoConCorreo;
  readonly citaId: string;
  readonly destinatarioId: string;
  readonly emailDestino: string;
  readonly intentos: number;
}

export interface ColaDeCorreosPort {
  /** Inserta el aviso como PENDIENTE. Resuelve el destinatario segun el tipo. */
  encolar(tipo: TipoConCorreo, citaId: string): Promise<void>;

  /**
   * Encola un RECORDATORIO_CITA por cada cita firme (AGENDADA o CONFIRMADA) que
   * empieza en `[desde, hasta)`. Idempotente: una cita que ya tiene su
   * recordatorio no recibe otro. Devuelve cuantos se encolaron AHORA.
   */
  encolarRecordatorios(desde: Date, hasta: Date): Promise<number>;

  /** Los pendientes cuyo `programadaPara` ya llego, los mas antiguos primero. */
  pendientes(ahora: Date, limite: number): Promise<readonly CorreoPendiente[]>;

  /** Datos para la plantilla, leidos AL ENVIAR: si la cita cambio, sale lo vigente. */
  datosDe(pendiente: CorreoPendiente): Promise<DatosDeAviso | null>;

  marcarEnviado(id: string, ahora: Date): Promise<void>;

  /** Suma un intento; con `reintentarEn` null, el aviso queda FALLIDA. */
  marcarFallo(
    id: string,
    error: string,
    reintentarEn: Date | null,
  ): Promise<void>;
}
