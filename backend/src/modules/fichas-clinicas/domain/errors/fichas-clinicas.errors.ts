import {
  ConflictoDeEstadoError,
  OperacionNoPermitidaError,
  RecursoNoEncontradoError,
  ValorInvalidoError,
} from '../../../../shared/domain/errors/domain.error';

/**
 * Errores de dominio del modulo de Fichas Clinicas y Odontograma.
 *
 * Extienden las categorias compartidas, asi que AllExceptionsFilter ya sabe
 * traducirlos (404, 409, 400 y 403) sin que haya que tocarlo.
 *
 * Ninguno lleva el identificador de un recurso ajeno en el mensaje: acabaria en
 * la respuesta HTTP y convertiria cada error en una confirmacion de que ese
 * registro existe. La excepcion razonada es NumeroPiezaFdiInvalidoError, que si
 * repite el valor recibido — porque es el dato que envio el propio cliente, no
 * informacion del sistema.
 */

export class FichaClinicaNoEncontradaError extends RecursoNoEncontradoError {
  constructor() {
    super('Ficha clinica no encontrada');
  }
}

/**
 * El paciente, el doctor o la cita indicada no existe.
 *
 * ORIGEN REAL: SQLSTATE 23503 (foreign_key_violation), que Prisma expone como
 * P2003. `fichas_clinicas` tiene tres claves foraneas —paciente, doctor y cita—,
 * todas ON DELETE RESTRICT.
 *
 * NO distingue cual de las tres fallo, por el mismo motivo que su hermana de
 * Citas: el mensaje generico evita confirmar la existencia de ids ajenos, y
 * nombrar la restriccion concreta expondria la estructura de la tabla. El
 * detalle queda en el log del servidor, localizable por traceId.
 */
export class ReferenciaClinicaNoEncontradaError extends RecursoNoEncontradoError {
  constructor() {
    super('El paciente o la cita indicada no existe');
  }
}

/**
 * El numero de pieza no corresponde a ninguna pieza dental en notacion FDI.
 *
 * Es 400 y no 409: la peticion esta mal formada, no choca con el estado del
 * sistema. El mensaje SI enumera los cuadrantes validos porque la notacion FDI
 * es un estandar publico (ISO 3950) y parte del contrato de la API; sin esa
 * informacion el cliente no puede corregir la peticion.
 *
 * ORIGEN DOBLE: lo lanza el value object NumeroPieza antes de tocar la base, y
 * tambien el adaptador al traducir el CHECK `chk_numero_pieza_fdi` (SQLSTATE
 * 23514) por si alguna ruta futura llegara a la escritura sin pasar por el VO.
 */
export class NumeroPiezaFdiInvalidoError extends ValorInvalidoError {
  constructor(public readonly recibido: number) {
    super(
      `${recibido} no es una pieza dental valida en notacion FDI. ` +
        'Los cuadrantes permanentes son 11-18, 21-28, 31-38 y 41-48.',
    );
  }
}

/**
 * El audio enviado para transcribir no es utilizable: vacio, demasiado grande o
 * con unos bytes que no corresponden a ningun formato de audio admitido.
 *
 * Es un ValorInvalidoError y sale como 400 con el texto generico del filtro,
 * igual que una imagen del portal con firma falsa. El caso habitual —el cliente
 * declara un tipo que no es audio— lo rechaza antes el `fileFilter` de multer
 * con un mensaje explicito; a este error solo llega quien declara audio y envia
 * otra cosa, y a ese no hace falta explicarle nada.
 */
export class AudioDeDictadoInvalidoError extends ValorInvalidoError {}

/**
 * Se intento modificar o borrar una fila del ledger clinico.
 *
 * ORIGEN REAL: SQLSTATE 23001 (restrict_violation), emitido por los triggers
 * `trg_bloquear_mutacion_fichas` y `trg_bloquear_mutacion_odontograma` de la
 * migracion 20260916120000_ledger_clinico.
 *
 * DEFENSA EN PROFUNDIDAD, NO UN CAMINO ACTIVO. La API de este modulo no expone
 * ningun PATCH, PUT ni DELETE, asi que hoy ninguna peticion HTTP puede provocar
 * este error. Existe para que el dia que alguien anada una ruta de escritura por
 * descuido, el rechazo del motor llegue como un 409 explicado y no como un 500
 * "Error interno del servidor" que nadie sabria interpretar.
 *
 * Es ConflictoDeEstado (409) y no 403: la operacion no es una cuestion de
 * permisos —ningun rol puede hacerlo, tampoco SUPERADMIN—, es que el recurso no
 * admite esa operacion en ningun caso.
 */
export class LedgerClinicoInmutableError extends ConflictoDeEstadoError {
  constructor() {
    super(
      'El historial clinico es inmutable: una correccion se registra como una ' +
        'entrada nueva, no modificando la anterior',
    );
  }
}

/**
 * Quien pide la operacion tiene rol ODONTOLOGO pero no tiene perfil de doctor
 * dado de alta.
 *
 * Es la distincion ROL / PERFIL que ya aparecio en Recepcionistas: `usuarios.rol`
 * es lo que lee RolesGuard, y la fila de `doctores` es otra cosa. Una cuenta
 * puede tener el rol sin tener todavia el perfil.
 *
 * Es 403 y NO 404, y aqui la asimetria con el resto del modulo es deliberada:
 * el solicitante esta preguntando por SU PROPIA situacion, no por un recurso
 * ajeno. No hay nada que ocultarle y un 404 le haria creer que el endpoint no
 * existe, cuando lo que falta es un alta administrativa que debe pedir. Ver la
 * justificacion completa en OperacionNoPermitidaError.
 */
export class DoctorSinPerfilError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Su cuenta tiene rol de odontologo pero no tiene perfil de doctor dado ' +
        'de alta. Solicite el alta antes de registrar fichas clinicas.',
    );
  }
}

/**
 * Quien pide firmar el acto clinico no es un odontologo.
 *
 * Se distingue de DoctorSinPerfilError a proposito, aunque ambos sean 403: uno
 * dice "le falta un alta administrativa" y el otro "este rol no firma actos
 * medicos, haga lo que haga". Colapsarlos en un solo error mandaria a un
 * SUPERADMIN a pedir un alta de doctor que no deberia tener.
 *
 * El caso que cubre es precisamente el del SUPERADMIN: lee cualquier ficha en
 * modo auditoria, pero no puede crear ninguna. Una ficha firmada por quien no
 * ejecuto el acto seria un registro sin responsable clinico real, y la tabla no
 * admite correccion posterior.
 */
export class FirmaClinicaNoPermitidaError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Solo un odontologo puede registrar un acto clinico. La cuenta de ' +
        'administracion tiene acceso de auditoria, no de firma.',
    );
  }
}

/**
 * La ficha ya no admite anotaciones: pasaron mas de 24 horas desde la consulta.
 *
 * 403 Y NO 409, como pide la regla: no es un conflicto de estado que el cliente
 * pueda resolver reintentando, es un permiso que vencio. El mensaje dice que
 * hacer en su lugar, porque el odontologo que llega aqui tiene algo que anotar.
 */
export class PeriodoDeEdicionExpiradoError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'El periodo legal de edicion de esta ficha (24 horas) ha expirado. ' +
        'Registre los hallazgos en una ficha nueva de la consulta actual.',
    );
  }
}
