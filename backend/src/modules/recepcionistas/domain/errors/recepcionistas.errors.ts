import {
  ConflictoDeEstadoError,
  RecursoNoEncontradoError,
} from '../../../../shared/domain/errors/domain.error';

/**
 * Errores de dominio del modulo Recepcionistas.
 *
 * Extienden las categorias compartidas, asi que AllExceptionsFilter ya sabe
 * traducirlos (404 y 409) sin que haya que tocarlo. Ese es el contrato del
 * molde: un modulo nuevo aporta sus errores, no modifica el filtro global.
 *
 * Ninguno lleva el identificador del recurso en el mensaje. El mensaje puede
 * acabar en la respuesta HTTP, y un identificador ahi convierte cada error en
 * una confirmacion de que ese registro existe. Para investigar esta el log del
 * servidor, localizable por traceId.
 *
 * Solo dos, frente a los cuatro de Doctores: `recepcionistas` tiene una unica
 * restriccion UNIQUE —`usuario_id`—, asi que no hace falta distinguir cual se
 * violo, y no existe ninguna operacion de modificacion que pueda denegarse.
 */

export class RecepcionistaNoEncontradoError extends RecursoNoEncontradoError {
  constructor() {
    super('Recepcionista no encontrado');
  }
}

/**
 * Esa cuenta ya tiene perfil de recepcionista.
 *
 * Corresponde al UNIQUE de recepcionistas.usuario_id. La comprobacion previa en
 * el caso de uso no sustituye a la restriccion del motor —entre el SELECT y el
 * INSERT cabe otra peticion—, asi que el adaptador traduce el P2002 a este
 * mismo error.
 */
export class RecepcionistaYaExisteError extends ConflictoDeEstadoError {
  constructor() {
    super('Esa cuenta ya tiene un perfil de recepcionista');
  }
}
