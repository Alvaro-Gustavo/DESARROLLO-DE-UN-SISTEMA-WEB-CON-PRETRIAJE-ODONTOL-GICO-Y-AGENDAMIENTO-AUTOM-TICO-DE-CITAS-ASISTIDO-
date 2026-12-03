import {
  ConflictoDeEstadoError,
  OperacionNoPermitidaError,
  RecursoNoEncontradoError,
} from '../../../../shared/domain/errors/domain.error';

/**
 * Errores de la administracion de cuentas (modulo de identidad).
 *
 * Extienden las categorias compartidas, asi que AllExceptionsFilter ya los
 * traduce sin tocarlo: 404, 409 y 403. Ninguno lleva el correo ni el
 * identificador en el mensaje, por el mismo motivo que en el resto de modulos.
 */

export class UsuarioNoEncontradoError extends RecursoNoEncontradoError {
  constructor() {
    super('Usuario no encontrado');
  }
}

/**
 * Ya hay una cuenta con ese correo.
 *
 * Es un 409 con el mensaje GENERICO del filtro: ni el correo ni la cuenta que lo
 * ocupa salen en la respuesta. Lo provoca el UNIQUE de `usuarios.email`, que es
 * la unica garantia real (entre un SELECT previo y el INSERT cabe otra peticion).
 */
export class CorreoYaRegistradoError extends ConflictoDeEstadoError {
  constructor() {
    super('Ya existe una cuenta con ese correo');
  }
}

/**
 * Un SUPERADMIN intento cambiar el rol, el estado o la contrasena de SU cuenta.
 *
 * Se prohibe por dos motivos:
 *   - Autobloqueo: un administrador que se degrada o se desactiva por error se
 *     queda fuera sin nadie que lo deshaga.
 *   - Sesion robada: cambiar la propia contrasena sin presentar la actual
 *     permitiria a quien secuestre una sesion de administrador apropiarse de la
 *     cuenta para siempre. El cambio autogestionado, con la contrasena actual,
 *     es un flujo distinto y esta pendiente.
 *
 * 403 con mensaje: el solicitante sabe que la cuenta existe (es la suya).
 */
export class OperacionSobreCuentaPropiaError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Un administrador no puede cambiar el rol, el estado ni la contrasena de su propia cuenta',
    );
  }
}

/**
 * El cambio dejaria la clinica sin ningun SUPERADMIN activo.
 *
 * Sin un SUPERADMIN nadie puede crear cuentas ni reactivar a nadie desde la
 * aplicacion: la unica salida seria editar la base a mano. Lo lanza el
 * repositorio, dentro de la transaccion que bloquea a los administradores, no
 * el caso de uso: una comprobacion previa no ve a otro administrador que este
 * siendo desactivado en paralelo.
 */
export class UltimoSuperadminError extends OperacionNoPermitidaError {
  constructor() {
    super('Debe quedar al menos un administrador activo');
  }
}
