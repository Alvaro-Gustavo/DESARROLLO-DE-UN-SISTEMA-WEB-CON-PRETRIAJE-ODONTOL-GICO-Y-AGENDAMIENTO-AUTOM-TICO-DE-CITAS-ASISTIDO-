import {
  DomainError,
  RespuestaExternaInvalidaError,
  ServicioExternoNoDisponibleError,
} from '../../../../shared/domain/errors/domain.error';

/**
 * Errores de la capa de inteligencia operativa.
 *
 * Los tres describen situaciones distintas y el filtro global los clasifica
 * distinto. Agruparlos en uno solo obligaria al cliente a adivinar si conviene
 * reintentar, corregir la entrada, o rendirse.
 */

/**
 * No hay proveedor configurado, o el proveedor no responde.
 *
 * Se mapea a **503** y no a 500: el servidor no tiene un bug, es que una
 * funcion opcional no esta disponible. El mensaje no nombra al proveedor ni
 * menciona variables de entorno — quien lo lee no puede hacer nada con eso y
 * quien ataca, si.
 */
export class AsistenteNoDisponibleError extends ServicioExternoNoDisponibleError {
  constructor() {
    super(
      'El asistente no esta disponible ahora mismo. Puede continuar sin el.',
    );
  }
}

/**
 * El modelo respondio algo que el dominio rechaza.
 *
 * Es el caso que justifica todo el diseño: la salida del LLM se valida contra
 * los mismos Value Objects que validan la entrada humana. Si el modelo propone
 * la pieza 29 —inexistente en FDI—, `NumeroPieza.crear()` la rechaza igual que
 * rechazaria a una persona que la escribiera a mano.
 *
 * NO es un 500: el sistema funciono exactamente como debia, filtrando una
 * salida invalida en la frontera. Y TAMPOCO es un 400, que fue su codigo hasta
 * el 2026-10-07: la peticion del cliente era impecable y quien devolvio algo
 * inutilizable fue el proveedor. Es un **502**, ver
 * `RespuestaExternaInvalidaError`.
 *
 * El mensaje termina invitando a reintentar porque es lo unico accionable: un
 * segundo intento suele acertar.
 */
export class SalidaDelModeloInvalidaError extends RespuestaExternaInvalidaError {
  constructor(detalle: string) {
    super(
      `La sugerencia del asistente no es valida: ${detalle}. Intente de nuevo.`,
    );
  }
}

/** Entrada demasiado larga para procesarse. Culpa del cliente, no del servidor. */
export class TextoDemasiadoLargoError extends DomainError {
  constructor(maximo: number) {
    super(`El texto supera el maximo de ${maximo} caracteres`);
  }
}
