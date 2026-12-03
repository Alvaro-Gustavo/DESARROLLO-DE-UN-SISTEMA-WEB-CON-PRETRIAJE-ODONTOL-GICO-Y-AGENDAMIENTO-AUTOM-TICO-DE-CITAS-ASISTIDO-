import {
  ConflictoDeEstadoError,
  OperacionNoPermitidaError,
  RecursoNoEncontradoError,
  ValorInvalidoError,
} from '../../../../shared/domain/errors/domain.error';
import {
  EstadoPresupuesto,
  transicionesPermitidas,
} from '../value-objects/estado-presupuesto.vo';

/**
 * Errores de dominio del modulo de Presupuestos.
 *
 * Extienden las categorias compartidas, asi que AllExceptionsFilter ya sabe
 * traducirlos (404, 409, 400 y 403) sin tocarlo.
 *
 * NOTA SOBRE LOS MENSAJES: el filtro global sustituye por "Solicitud invalida"
 * el texto de cualquier DomainError que no sea OperacionNoPermitidaError. Es
 * correcto —esos mensajes pueden describir estado interno—, pero significa que
 * el detalle de un ValorInvalidoError no llega al cliente. Por eso las reglas
 * que el usuario PUEDE corregir se validan tambien en el DTO, donde el
 * ValidationPipe si deja pasar el texto. Es la leccion que dejo el modulo de
 * Fichas Clinicas con la notacion FDI.
 */

export class PresupuestoNoEncontradoError extends RecursoNoEncontradoError {
  constructor() {
    super('Presupuesto no encontrado');
  }
}

/**
 * El paciente, el doctor o alguno de los tipos de tratamiento no existe.
 *
 * ORIGEN REAL: SQLSTATE 23503 (foreign_key_violation), que Prisma expone como
 * P2003. `presupuestos` referencia paciente y doctor; `presupuesto_items`
 * referencia el presupuesto y el tipo de tratamiento. Las cuatro son
 * ON DELETE RESTRICT.
 *
 * NO distingue cual fallo, por el mismo motivo que sus hermanas de Citas y
 * Fichas: el mensaje generico evita confirmar la existencia de ids ajenos, y
 * nombrar la restriccion expondria la estructura de la tabla.
 */
export class ReferenciaDePresupuestoNoEncontradaError extends RecursoNoEncontradoError {
  constructor() {
    super('El paciente o alguno de los tratamientos indicados no existe');
  }
}

/*
 * MontoInvalidoError NO se declara aqui: vive en el nucleo compartido, junto al
 * value object `Dinero` que lo lanza. Se movio al abrir el ledger financiero,
 * que necesita los mismos importes exactos. Ver
 * `shared/domain/errors/domain.error`.
 */

/**
 * Se pidio una transicion que la maquina de estados no permite.
 *
 * El mensaje SI enumera los estados validos desde el actual, igual que su
 * hermana de Citas: la maquina de estados es parte del contrato publico de la
 * API y sin esa informacion el cliente no puede corregir la peticion.
 */
export class TransicionDePresupuestoInvalidaError extends ConflictoDeEstadoError {
  constructor(
    public readonly desde: EstadoPresupuesto,
    public readonly hacia: EstadoPresupuesto,
  ) {
    const permitidas = transicionesPermitidas(desde);
    const detalle =
      permitidas.length === 0
        ? 'es un estado final y no admite cambios'
        : `solo admite: ${permitidas.join(', ')}`;

    super(`No se puede pasar de ${desde} a ${hacia}: ${desde} ${detalle}`);
  }
}

/**
 * Se intento aceptar un presupuesto cuya vigencia ya expiro.
 *
 * ES LA REGLA QUE JUSTIFICA TODO EL DISENO DEL VENCIMIENTO. Derivar el estado
 * VENCIDO al leer seria un adorno si el sistema permitiera aceptarlo igualmente;
 * lo que hace que la fecha signifique algo es este rechazo.
 *
 * Es 409 y no 400: la peticion esta bien formada, lo que falla es que choca con
 * el estado actual del sistema — y ese estado depende del reloj, no del cuerpo
 * de la peticion.
 *
 * Se distingue de TransicionDePresupuestoInvalidaError a proposito: alli el
 * salto es ilegal en cualquier momento; aqui era legal ayer y dejo de serlo. El
 * cliente necesita saber cual de las dos cosas le pasa, porque la respuesta es
 * distinta: corregir la peticion, o pedir un presupuesto nuevo.
 */
export class PresupuestoVencidoError extends ConflictoDeEstadoError {
  constructor() {
    super(
      'El presupuesto ha vencido y ya no puede aceptarse. Solicite uno nuevo ' +
        'al odontologo que lo emitio.',
    );
  }
}

/** Un presupuesto sin lineas no es una oferta. */
export class PresupuestoSinItemsError extends ValorInvalidoError {
  constructor() {
    super('Un presupuesto debe incluir al menos un tratamiento');
  }
}

/**
 * Solo el odontologo que emitio el presupuesto puede enviarlo al paciente.
 *
 * Es 403 y no 404, a diferencia del resto de rechazos del modulo, y la asimetria
 * es deliberada: para llegar aqui el solicitante YA ha podido leer el
 * presupuesto —los presupuestos son visibles para todo el personal clinico—, asi
 * que ocultar su existencia no protegeria nada y un 404 le haria creer que
 * desaparecio. Ver la justificacion completa en OperacionNoPermitidaError.
 */
export class EnvioAjenoNoPermitidoError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Solo el odontologo que emitio el presupuesto puede enviarlo al paciente',
    );
  }
}

/**
 * Quien pide la operacion tiene rol ODONTOLOGO pero no tiene perfil de doctor
 * dado de alta.
 *
 * La distincion ROL / PERFIL, otra vez: `usuarios.rol` es lo que lee RolesGuard;
 * la fila de `doctores` es otra cosa.
 */
export class DoctorSinPerfilError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Su cuenta tiene rol de odontologo pero no tiene perfil de doctor dado ' +
        'de alta. Solicite el alta antes de emitir presupuestos.',
    );
  }
}

/**
 * Quien pide emitir el presupuesto no es un odontologo.
 *
 * Se distingue de DoctorSinPerfilError aunque ambos sean 403: uno dice "le falta
 * un alta administrativa" y el otro "este rol no emite presupuestos". Colapsarlos
 * mandaria a un recepcionista a pedir un alta de doctor que no deberia tener.
 */
export class EmisionNoPermitidaError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Solo un odontologo puede emitir un presupuesto: es quien planifica el ' +
        'tratamiento y fija su alcance.',
    );
  }
}
