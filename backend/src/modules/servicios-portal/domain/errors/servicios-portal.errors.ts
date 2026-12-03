import {
  OperacionNoPermitidaError,
  RecursoNoEncontradoError,
  ServicioExternoNoDisponibleError,
} from '../../../../shared/domain/errors/domain.error';

/**
 * Errores de dominio del modulo ServiciosPortal.
 *
 * Extienden las categorias compartidas, asi que AllExceptionsFilter ya sabe
 * traducirlos sin que haya que tocarlo.
 */

export class ServicioPortalNoEncontradoError extends RecursoNoEncontradoError {
  constructor() {
    super('Servicio del portal no encontrado');
  }
}

/**
 * Un rol sin permiso intenta administrar el contenido del portal.
 *
 * ES 403 Y NO 404, al contrario que en Pacientes o Fichas Clinicas. La razon es
 * que aqui NO hay nada que ocultar: el contenido del portal es publico por
 * definicion —cualquiera lo ve sin sesion— asi que fingir que el recurso no
 * existe no protegeria ningun secreto y solo confundiria a un odontologo que
 * intentara editarlo. El mensaje llega al cliente, porque los 403 son la
 * excepcion que `AllExceptionsFilter` deja pasar.
 */
export class GestionDelPortalNoPermitidaError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'El contenido del portal lo administra recepcion. Consulte con el personal autorizado',
    );
  }
}

/**
 * El archivo se recibio pero no se pudo escribir en disco.
 *
 * `ServicioExternoNoDisponible` —503— y no un 500: el disco es infraestructura
 * ajena al dominio, igual que el proveedor de IA. Un 503 le dice al cliente que
 * REINTENTE, que es exactamente lo correcto cuando el volumen esta lleno o los
 * permisos de la carpeta estan mal: el problema no es su peticion.
 *
 * Es ademas uno de los dos codigos cuyo mensaje de dominio llega al cliente, lo
 * que permite distinguir «no se pudo guardar» de «la imagen no es valida» sin
 * mirar el log del servidor.
 */
export class AlmacenDeImagenesNoDisponibleError extends ServicioExternoNoDisponibleError {
  constructor() {
    super(
      'No se pudo guardar la imagen en este momento. Intentelo de nuevo en unos minutos',
    );
  }
}
