import type { RespuestaError } from '@/types/api';

/**
 * Un error devuelto por el backend, ya clasificado.
 *
 * Existe para que la interfaz no tenga que mirar codigos HTTP sueltos repartidos
 * por los componentes: la decision de que significa cada codigo se toma UNA vez,
 * aqui.
 */
export class ErrorDeApi extends Error {
  constructor(
    readonly status: number,
    readonly mensaje: string,
    /** Solo presente en errores del servidor; es lo que hace accionable un 500. */
    readonly traceId: string | null,
  ) {
    super(mensaje);
    this.name = 'ErrorDeApi';
  }

  /** Sesion ausente, caducada o revocada. */
  get esNoAutenticado(): boolean {
    return this.status === 401;
  }

  /** Identificado, pero sin permiso para esta operacion. */
  get esProhibido(): boolean {
    return this.status === 403;
  }

  get esNoEncontrado(): boolean {
    return this.status === 404;
  }

  /** Fallo del servidor. El unico caso en el que se muestra el traceId. */
  get esDelServidor(): boolean {
    return this.status >= 500;
  }
}

/** La peticion no llego a salir o no hubo respuesta. */
export class ErrorDeRed extends Error {
  constructor(causa: unknown) {
    super('No se pudo contactar con el servidor. Revise su conexion.');
    this.name = 'ErrorDeRed';
    this.cause = causa;
  }
}

/**
 * Convierte una respuesta HTTP fallida en un ErrorDeApi.
 *
 * El backend responde siempre con la misma forma (`RespuestaError`), pero esto
 * NO lo asume: si el cuerpo no es el esperado —un 502 de un proxy intermedio,
 * por ejemplo— cae a un mensaje generico en vez de reventar al parsear. Un
 * fallo al construir el error taparia el error real.
 */
export async function errorDesdeRespuesta(
  respuesta: Response,
): Promise<ErrorDeApi> {
  let mensaje = `Error ${respuesta.status}`;
  let traceId: string | null = null;

  try {
    const cuerpo = (await respuesta.json()) as Partial<RespuestaError>;
    if (typeof cuerpo.message === 'string' && cuerpo.message.length > 0) {
      mensaje = cuerpo.message;
    }
    if (typeof cuerpo.traceId === 'string') {
      traceId = cuerpo.traceId;
    }
  } catch {
    // Cuerpo vacio o no-JSON. Se queda el mensaje generico.
  }

  return new ErrorDeApi(respuesta.status, mensaje, traceId);
}

/**
 * Texto que se le ensena al usuario.
 *
 * Los mensajes del backend ya estan redactados para el cliente —el filtro global
 * sustituye por "Solicitud invalida" cualquier detalle interno— asi que se
 * muestran tal cual. Lo unico que se anade es el traceId en los 5xx, porque sin
 * el un "error interno" no le sirve a nadie para pedir ayuda.
 */
export function mensajeParaUsuario(error: unknown): string {
  if (error instanceof ErrorDeApi) {
    return error.esDelServidor && error.traceId !== null
      ? `${error.mensaje} (referencia: ${error.traceId})`
      : error.mensaje;
  }
  if (error instanceof ErrorDeRed) {
    return error.message;
  }
  return 'Ha ocurrido un error inesperado.';
}
