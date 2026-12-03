export const TRANSPORTE_DE_CORREO = Symbol('TRANSPORTE_DE_CORREO');

export interface AdjuntoEnLinea {
  /** Ruta absoluta del archivo en el disco del servidor. */
  readonly ruta: string;
  /** El `cid:` con el que lo referencia el HTML (`<img src="cid:...">`). */
  readonly cid: string;
  readonly nombre: string;
}

export interface MensajeDeCorreo {
  readonly para: string;
  readonly asunto: string;
  readonly html: string;
  /** Version en texto plano: la leen los clientes sin HTML y los filtros antispam. */
  readonly texto: string;
  readonly adjuntos: readonly AdjuntoEnLinea[];
}

/**
 * Por donde sale un correo. Un puerto para que las pruebas no envien nada real
 * y para que cambiar SMTP por la API de un proveedor sea un adaptador nuevo.
 */
export interface TransporteDeCorreoPort {
  /** Si es `false`, el despachador ni siquiera lee la cola. */
  readonly configurado: boolean;

  /** Lanza si el servidor rechaza el envio; el despachador lo reintenta. */
  enviar(mensaje: MensajeDeCorreo): Promise<void>;
}
