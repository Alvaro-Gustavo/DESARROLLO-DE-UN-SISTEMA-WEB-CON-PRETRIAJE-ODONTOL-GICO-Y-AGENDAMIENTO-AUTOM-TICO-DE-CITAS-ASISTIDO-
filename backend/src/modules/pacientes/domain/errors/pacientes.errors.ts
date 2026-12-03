import {
  ConflictoDeEstadoError,
  RecursoNoEncontradoError,
} from '../../../../shared/domain/errors/domain.error';

/**
 * Errores de dominio del modulo Pacientes.
 *
 * Extienden las categorias compartidas, asi que AllExceptionsFilter ya sabe
 * traducirlos (404 y 409) sin que haya que tocarlo. Ese es el contrato del
 * molde: un modulo nuevo aporta sus errores, no modifica el filtro global.
 *
 * Ninguno lleva el id del recurso en el mensaje. El mensaje puede acabar en la
 * respuesta HTTP, y un identificador ahi convierte cada error en una
 * confirmacion de que ese registro existe. Para investigar esta el log del
 * servidor, localizable por traceId.
 */

export class PacienteNoEncontradoError extends RecursoNoEncontradoError {
  constructor() {
    super('Paciente no encontrado');
  }
}

/**
 * Ya hay una ficha para esa cuenta.
 *
 * Corresponde al UNIQUE de pacientes.usuario_id. La comprobacion previa en el
 * caso de uso no sustituye a la restriccion del motor —entre el SELECT y el
 * INSERT cabe otra peticion—, asi que el adaptador de Prisma tambien traducira
 * el P2002 a este mismo error.
 */
export class PacienteYaRegistradoError extends ConflictoDeEstadoError {
  constructor() {
    super('Esa cuenta ya tiene una ficha de paciente');
  }
}
