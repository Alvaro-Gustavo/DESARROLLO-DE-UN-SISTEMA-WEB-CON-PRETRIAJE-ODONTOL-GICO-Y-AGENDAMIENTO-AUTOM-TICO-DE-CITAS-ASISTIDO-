import {
  ConflictoDeEstadoError,
  OperacionNoPermitidaError,
  RecursoNoEncontradoError,
} from '../../../../shared/domain/errors/domain.error';

/**
 * Errores de dominio del modulo Doctores.
 *
 * Extienden las categorias compartidas, asi que AllExceptionsFilter ya sabe
 * traducirlos (404 y 409) sin que haya que tocarlo. Ese es el contrato del
 * molde: un modulo nuevo aporta sus errores, no modifica el filtro global.
 *
 * Ninguno lleva el identificador del recurso en el mensaje. El mensaje puede
 * acabar en la respuesta HTTP, y un identificador ahi convierte cada error en
 * una confirmacion de que ese registro existe. Para investigar esta el log del
 * servidor, localizable por traceId.
 */

export class DoctorNoEncontradoError extends RecursoNoEncontradoError {
  constructor() {
    super('Doctor no encontrado');
  }
}

/**
 * Esa cuenta ya tiene perfil de doctor.
 *
 * Corresponde al UNIQUE de doctores.usuario_id.
 */
export class DoctorYaExisteError extends ConflictoDeEstadoError {
  constructor() {
    super('Esa cuenta ya tiene un perfil de doctor');
  }
}

/**
 * Ya hay otro doctor con ese numero de colegiatura.
 *
 * Corresponde al UNIQUE de doctores.numero_colegiatura, que es una restriccion
 * DISTINTA de la de usuario_id.
 *
 * Por que dos errores y no uno: el modelo Doctor tiene DOS columnas unicas,
 * cosa que Paciente no tenia. Prisma lanza el mismo codigo P2002 en ambos
 * casos, asi que el adaptador de la Fase 2 debera mirar `error.meta.target`
 * para saber cual de las dos se violo. Si se colapsaran en un unico error, el
 * mensaje diria "esa cuenta ya tiene perfil" a recepcion cuando lo que ocurre
 * es que tecleo la matricula de otro colega, y la correccion seria imposible de
 * adivinar.
 *
 * Es un conflicto de estado y no un valor invalido: la matricula esta bien
 * formada —el VO la acepto—, lo que falla es que ya esta tomada, y eso solo se
 * sabe consultando el sistema.
 */
export class NumeroColegiaturaDuplicadoError extends ConflictoDeEstadoError {
  constructor() {
    super('Ya existe un doctor registrado con ese numero de colegiatura');
  }
}

/**
 * Un odontologo intento cambiar su propio numero de colegiatura.
 *
 * El numero de colegiatura NO es un dato descriptivo: es la credencial que
 * acredita la habilitacion profesional ante el colegio, y es lo que vincula
 * cada tratamiento firmado con un profesional verificable. Si su titular
 * pudiera reescribirlo, podria atribuirse la matricula de otro colega —o una
 * inventada— y el historial clinico dejaria de identificar a quien realmente
 * atendio. La correccion existe, pero es un acto administrativo que exige
 * cotejar el documento del colegio, y por eso queda reservada a SUPERADMIN.
 *
 * Es 403 y no 404 a proposito: el doctor sabe perfectamente que su perfil
 * existe, porque es el suyo. Un 404 le haria creer que desaparecio.
 */
/**
 * Alguien del personal intento editar el perfil profesional de otro.
 *
 * El personal —recepcion y los propios odontologos— PUEDE consultar cualquier
 * perfil: el cuadro profesional es informacion interna compartida, y el listado
 * ya lo expone. Editarlo es otra cosa. La especialidad con la que figura un
 * odontologo determina que tratamientos se le asignan, asi que solo la cambia
 * el titular o un administrador.
 *
 * Es 403 y no 404 precisamente porque el solicitante SI puede ver ese perfil.
 * Devolverle un 404 sobre un registro que acaba de leer en el listado seria
 * incoherente y no ocultaria nada. A quien no puede verlo —un paciente— se le
 * responde 404 antes de llegar aqui.
 */
export class PerfilAjenoNoModificableError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Solo el propio odontologo o un administrador pueden modificar este perfil',
    );
  }
}

export class ColegiaturaNoModificableError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'El numero de colegiatura solo puede modificarlo un administrador. Solicite el cambio adjuntando el documento del colegio profesional.',
    );
  }
}

/**
 * Solo un odontologo redacta su perfil publico. 403: quien llama sabe que el
 * endpoint existe; lo que no tiene es un perfil de doctor que presentar.
 */
export class PerfilPublicoNoPermitidoError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Solo un odontologo puede editar su perfil publico del directorio.',
    );
  }
}
