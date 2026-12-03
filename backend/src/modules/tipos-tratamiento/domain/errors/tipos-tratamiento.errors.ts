import {
  ConflictoDeEstadoError,
  OperacionNoPermitidaError,
  RecursoNoEncontradoError,
  ValorInvalidoError,
} from '../../../../shared/domain/errors/domain.error';

/**
 * Errores de dominio del catalogo de Tipos de Tratamiento.
 *
 * Extienden las categorias compartidas, asi que AllExceptionsFilter ya sabe
 * traducirlos (404, 409, 400 y 403) sin tocarlo.
 *
 * NOTA SOBRE LOS MENSAJES, la misma que dejo escrita Presupuestos: el filtro
 * global sustituye por "Solicitud invalida" el texto de cualquier DomainError
 * que no sea OperacionNoPermitidaError. Es correcto —esos mensajes pueden
 * describir estado interno—, pero significa que el detalle de un
 * ValorInvalidoError no llega al cliente. Por eso las reglas que el usuario
 * PUEDE corregir se validan tambien en el DTO, donde el ValidationPipe si deja
 * pasar el texto.
 */

export class TipoTratamientoNoEncontradoError extends RecursoNoEncontradoError {
  constructor() {
    super('Tipo de tratamiento no encontrado');
  }
}

/**
 * El doctor al que se quiere atribuir el tratamiento no existe.
 *
 * ORIGEN REAL: SQLSTATE 23503 (foreign_key_violation), que Prisma expone como
 * P2003. `tipos_tratamiento.doctor_id` referencia `doctores` con ON DELETE
 * RESTRICT.
 *
 * En la practica es casi inalcanzable desde la API —el doctor se resuelve desde
 * el token, no del cuerpo— pero se traduce igualmente: el hueco real es la
 * carrera entre dar de baja un doctor y dar de alta un tratamiento suyo, y en
 * esa carrera el motor tiene la ultima palabra.
 */
export class DoctorDelCatalogoNoEncontradoError extends RecursoNoEncontradoError {
  constructor() {
    super('El doctor indicado no existe');
  }
}

/**
 * Ese doctor ya tiene un tratamiento con ese nombre.
 *
 * ORIGEN REAL: SQLSTATE 23505 (unique_violation) sobre `@@unique([doctorId,
 * nombre])`, que Prisma expone como P2002.
 *
 * ES 409 Y NO 400 a proposito: la peticion esta perfectamente bien formada. Lo
 * que falla es que choca con el estado actual del catalogo, y ese estado pudo
 * cambiar hace un segundo por otra peticion. Un 400 le diria al cliente que
 * corrija un cuerpo que era correcto.
 *
 * EL MENSAJE SI NOMBRA EL TRATAMIENTO, a diferencia de los errores de referencia
 * del modulo, y no es una filtracion: para llegar aqui el solicitante esta dando
 * de alta en SU PROPIO catalogo, asi que el nombre que colisiona es suyo y ya
 * podia listarlo. Ocultarselo solo le impediria entender por que le rechazan el
 * alta.
 */
export class NombreDeTratamientoDuplicadoError extends ConflictoDeEstadoError {
  constructor(public readonly nombre: string) {
    super(
      `Ya existe un tratamiento llamado "${nombre}" en su catalogo. ` +
        'Si lo habia dado de baja, reactivelo en vez de crearlo de nuevo.',
    );
  }
}

/** El nombre no cumple la invariante del value object. */
export class NombreDeTratamientoInvalidoError extends ValorInvalidoError {}

/** La duracion no cumple la invariante del value object. */
export class DuracionDeTratamientoInvalidaError extends ValorInvalidoError {}

/**
 * Se pidio una actualizacion que no cambia ningun campo.
 *
 * Es 400 y no un 200 silencioso: un PATCH con el cuerpo vacio —o con solo campos
 * desconocidos que el whitelist descarto— casi siempre significa que el cliente
 * creia estar enviando algo. Devolverle el recurso intacto le confirmaria un
 * cambio que no ocurrio.
 */
export class ActualizacionVaciaError extends ValorInvalidoError {
  constructor() {
    super(
      'No se indico ningun campo que actualizar. Envie al menos uno de: ' +
        'nombre, precioBase, duracionMinutos o activo.',
    );
  }
}

/**
 * Se pidio la FAQ sin decir de que odontologo es el catalogo.
 *
 * NO SE ELIGE UNO POR DEFECTO, y esa ausencia es la regla del modulo llevada a
 * la capa de IA. `@@unique([doctorId, nombre])` significa que "¿cuanto cuesta una
 * endodoncia?" no tiene UNA respuesta: tiene tantas como odontologos la ofrezcan,
 * y son distintas a proposito. Responder con el catalogo de cualquiera —o con una
 * mezcla de los tres— daria al paciente un precio que nadie cobra.
 *
 * Es 400 y no 404: la peticion esta incompleta, no apunta a un recurso ausente.
 * El unico caso en que `doctorId` puede omitirse es el de un odontologo
 * preguntando por el suyo, que es lo unico que tiene un valor por defecto obvio.
 */
export class DoctorDelCatalogoNoIndicadoError extends ValorInvalidoError {
  constructor() {
    super(
      'Indique el odontologo cuyo catalogo desea consultar: cada uno tiene ' +
        'sus propios tratamientos, duraciones y precios.',
    );
  }
}

/**
 * Quien pide la operacion no es un odontologo.
 *
 * EL CATALOGO ES UN JUICIO CLINICO Y COMERCIAL A LA VEZ: decidir que
 * tratamientos se ofrecen, cuanto duran y cuanto cuestan. Por eso SUPERADMIN
 * queda FUERA, igual que en la emision de presupuestos y en la firma de fichas.
 * Un administrador que pudiera publicar tratamientos en el catalogo de un
 * odontologo estaria fijando, sin responsable profesional detras, el precio y la
 * duracion con los que despues se atiende a un paciente.
 */
export class GestionDeCatalogoNoPermitidaError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Solo un odontologo puede gestionar un catalogo de tratamientos: es ' +
        'quien decide que ofrece, cuanto dura y cuanto cuesta.',
    );
  }
}

/**
 * Un odontologo intento tocar el catalogo de otro.
 *
 * ES LA REGLA CENTRAL DEL MODULO. El consultorio tiene tres odontologos
 * independientes que comparten local pero no tarifas: "Endodoncia" puede costar
 * distinto segun quien la haga, y cada uno responde de lo que ofrece. Sin este
 * rechazo, `@@unique([doctorId, nombre])` seria solo una curiosidad del esquema.
 *
 * ES 403 Y NO 404, al contrario que la mayoria de rechazos de acceso del
 * sistema, y la asimetria es deliberada: el listado del catalogo esta abierto a
 * todo el personal clinico, asi que para llegar aqui el solicitante YA PUEDE VER
 * ese tratamiento. Ocultar su existencia con un 404 no protegeria nada —no hay
 * informacion que filtrar— y ademas le haria creer que el recurso desaparecio.
 * Es el mismo razonamiento que sostiene EnvioAjenoNoPermitidoError en
 * Presupuestos, y la excepcion esta justificada en OperacionNoPermitidaError.
 */
export class CatalogoAjenoNoPermitidoError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Cada odontologo gestiona unicamente su propio catalogo de tratamientos.',
    );
  }
}

/**
 * Quien pide la operacion tiene rol ODONTOLOGO pero no tiene perfil de doctor
 * dado de alta.
 *
 * La distincion ROL / PERFIL, otra vez: `usuarios.rol` es lo que lee RolesGuard;
 * la fila de `doctores` es otra cosa, y `tipos_tratamiento.doctor_id` apunta a
 * la segunda.
 *
 * SE DECLARA AQUI Y NO EN shared/ aunque Fichas Clinicas y Presupuestos tengan
 * uno equivalente. Lo que se unifico al llegar este tercer consumidor fue el
 * PUERTO —la pregunta "¿que doctor es este usuario?"—, no la respuesta a "que
 * hago si no hay perfil": el texto accionable cambia con el dominio, y aqui lo
 * que el usuario no puede hacer todavia es publicar tratamientos.
 */
export class DoctorSinPerfilError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Su cuenta tiene rol de odontologo pero no tiene perfil de doctor dado ' +
        'de alta. Solicite el alta antes de gestionar su catalogo.',
    );
  }
}
