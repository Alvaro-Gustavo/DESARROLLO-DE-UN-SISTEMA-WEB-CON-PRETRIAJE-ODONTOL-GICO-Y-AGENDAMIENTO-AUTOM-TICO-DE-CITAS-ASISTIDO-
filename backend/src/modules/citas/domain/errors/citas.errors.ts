import {
  ConflictoDeEstadoError,
  OperacionNoPermitidaError,
  RecursoNoEncontradoError,
  ValorInvalidoError,
} from '../../../../shared/domain/errors/domain.error';

import { EstadoCita, transicionesPermitidas } from '../value-objects/estado-cita.vo';

/**
 * Errores de dominio del modulo Citas.
 *
 * Extienden las categorias compartidas, asi que AllExceptionsFilter ya sabe
 * traducirlos (404 y 409) sin que haya que tocarlo.
 *
 * Ninguno lleva el identificador del recurso en el mensaje: acabaria en la
 * respuesta HTTP y convertiria cada error en una confirmacion de que ese
 * registro existe. Para investigar esta el log del servidor, localizable por
 * traceId.
 */

export class CitaNoEncontradaError extends RecursoNoEncontradoError {
  constructor() {
    super('Cita no encontrada');
  }
}

/**
 * El doctor ya tiene otra cita que se cruza con la franja pedida.
 *
 * ORIGEN REAL: SQLSTATE 23P01 (exclusion_violation) del constraint
 * `excl_citas_doctor_sin_solapamiento`. El adaptador lo traduce.
 *
 * Por que la comprobacion vive en la base y no solo en el dominio: entre leer
 * la agenda y escribir la cita cabe otra peticion. Dos recepcionistas
 * agendando a la vez para el mismo doctor pasarian ambas la validacion previa y
 * escribirian dos citas cruzadas. El EXCLUDE es la unica garantia que no tiene
 * esa ventana, porque el motor evalua el solapamiento dentro de la propia
 * escritura.
 *
 * Es ConflictoDeEstado (409) y no un valor invalido (400): la franja pedida
 * esta perfectamente bien formada, lo que falla es que ya esta ocupada, y eso
 * solo se sabe consultando el estado del sistema.
 */
export class SolapamientoCitasError extends ConflictoDeEstadoError {
  constructor() {
    super(
      'El doctor ya tiene una cita que se cruza con esa franja horaria',
    );
  }
}

/**
 * El motor aborto el agendamiento por un conflicto de concurrencia (40P01 o
 * 40001).
 *
 * Con el bloqueo por odontologo que toma `PrismaCitaRepository.crear`, dos
 * agendamientos simultaneos ya no llegan aqui: el segundo espera y sale por
 * `SolapamientoCitasError`. Esta clase es la red para quien escriba en la agenda
 * sin tomar ese bloqueo. Sin ella, el perdedor recibia un 500 —medido: siete de
 * ocho peticiones simultaneas en una ronda de cada treinta— cuando lo correcto es
 * volver a intentarlo. Ver `agenda-concurrente.ts`.
 */
export class ConflictoDeConcurrenciaEnCitasError extends ConflictoDeEstadoError {
  constructor() {
    super(
      'Otra operacion sobre la agenda de ese odontologo se cruzo con esta. Vuelva a intentarlo',
    );
  }
}

/**
 * Se pidio una transicion que la maquina de estados no permite.
 *
 * El mensaje SI enumera los estados validos desde el actual, y es deliberado:
 * no es informacion sensible —la maquina de estados es parte del contrato de la
 * API— y sin ella el cliente no puede corregir la peticion. Contrasta con los
 * errores de autorizacion, donde enumerar lo permitido si ayudaria a un
 * atacante.
 */
export class TransicionDeEstadoInvalidaError extends ConflictoDeEstadoError {
  constructor(
    public readonly desde: EstadoCita,
    public readonly hacia: EstadoCita,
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
 * El paciente, el doctor o el tipo de tratamiento indicado no existe.
 *
 * ORIGEN REAL: SQLSTATE 23503 (foreign_key_violation), que Prisma expone como
 * P2003. La tabla `citas` tiene CUATRO claves foraneas —paciente, doctor, tipo
 * de tratamiento y creador—, todas ON DELETE RESTRICT.
 *
 * NO distingue cual de las cuatro fallo, y es una decision consciente. El
 * mensaje publico de RecursoNoEncontradoError es generico por diseno, para no
 * confirmar la existencia de ids ajenos; ademas, nombrar la restriccion
 * concreta expondria la estructura interna de la tabla. El detalle queda en el
 * log del servidor con su traceId.
 *
 * COSTE ASUMIDO, anotado para revision: recepcion recibe un 404 sin saber cual
 * de los tres identificadores erro. Cerrarlo exigiria validar las tres FK en el
 * caso de uso con consultas explicitas —tres viajes a la base que ademas
 * seguirian teniendo una ventana de carrera— o ampliar el filtro global para
 * que esta categoria concreta lleve mensaje propio.
 */
export class ReferenciaDeCitaNoEncontradaError extends RecursoNoEncontradoError {
  constructor() {
    super(
      'El paciente, el doctor o el tipo de tratamiento indicado no existe',
    );
  }
}

/**
 * El rol del solicitante no accede a la prediccion de inasistencia.
 *
 * 403 y no 404: quien pide esto es personal autenticado de la clinica o un
 * paciente, y en ambos casos ya sabe que el recurso existe. La categoria es
 * OperacionNoPermitidaError porque el mensaje SI es accionable — dice que la
 * funcion es de gestion de agenda, no que el paciente no exista.
 *
 * El caso que motiva esta clase es el PACIENTE: se le excluye no por secreto
 * sino porque un score sobre su propia conducta no es algo que pueda corregir
 * ni rebatir, y no le ayuda a asistir.
 */
export class AccesoAlRiesgoNoPermitidoError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'La prediccion de inasistencia es una herramienta de gestion de agenda',
    );
  }
}

/**
 * La cuenta tiene rol PACIENTE pero no tiene ficha de paciente dada de alta.
 *
 * Es la distincion ROL / PERFIL, la misma que documenta `PerfilDoctorPort` para
 * los odontologos: no es un error del sistema, es un paso administrativo que
 * falta. 409 y no 403, porque no se le esta negando un permiso — se le dice que
 * su expediente no existe todavia.
 *
 * `ListarCitasUseCase` resuelve el mismo caso devolviendo una pagina VACIA, y la
 * asimetria es deliberada: alli la respuesta honesta a «dame mis citas» de quien
 * no tiene expediente es «ninguna», mientras que aqui «crea una reserva» no se
 * puede cumplir en absoluto y callarlo dejaria al paciente esperando una cita que
 * nunca existio.
 */
export class PacienteSinPerfilError extends ConflictoDeEstadoError {
  constructor() {
    super(
      'Esta cuenta no tiene ficha de paciente dada de alta: no puede reservar todavia',
    );
  }
}

/**
 * Un paciente intenta reservar declarando el expediente de otra persona.
 *
 * 403 CON MENSAJE, porque `AllExceptionsFilter` deja pasar el texto de los 403 y
 * aqui el texto es lo unico accionable: explica que la reserva se crea para uno
 * mismo, que es lo que el cliente tiene que corregir.
 *
 * SE RECHAZA EN VEZ DE IMPONERSE EN SILENCIO, y es la diferencia con
 * `ListarCitasUseCase`, que para el filtro de un listado IMPONE el `pacienteId`
 * del token sin avisar. La asimetria tiene causa: imponer al LEER solo estrecha el
 * resultado —quien pide de mas recibe de menos y no pasa nada—, pero imponer al
 * ESCRIBIR crearia una cita distinta de la pedida. Un paciente que teclea mal un
 * identificador acabaria con una cita a su nombre creyendo haberla pedido para
 * otro, y la descubriria el dia que no se presente.
 *
 * No nombra el identificador ajeno: repetirlo confirmaria que existe.
 */
export class ReservaParaOtroPacienteError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Solo puede reservar para usted mismo: no indique un expediente distinto del suyo',
    );
  }
}

/**
 * Se intenta agendar sin decir para quien, con una cuenta que no es de paciente.
 *
 * `pacienteId` es opcional en el DTO para que el paciente no tenga que enviar su
 * propio identificador —el token ya lo dice—, y esa opcionalidad obliga a cerrar
 * el caso contrario: recepcion SI tiene que declarar el beneficiario, porque su
 * token no identifica a ningun paciente.
 */
export class BeneficiarioNoDeclaradoError extends ValorInvalidoError {
  constructor() {
    super('Indique el paciente para el que se agenda la cita');
  }
}

/**
 * Se confirma el pago de una cita que ya no esta RESERVADA (RN-05, RN-06).
 *
 * ES LA CARRERA REAL DEL SISTEMA, y merece un error propio en vez de reusar
 * `TransicionDeEstadoInvalidaError`. El caso concreto: recepcion abre la ficha de
 * una reserva, verifica el QR, y mientras lo hace el barrido expira la retencion
 * porque el plazo vencio. Al pulsar confirmar, la cita ya es EXPIRADA.
 *
 * El mensaje nombra el estado en el que se encontro, porque es lo unico que
 * permite a recepcion entender que hacer: si dice EXPIRADA, hay que reservar de
 * nuevo y la franja puede estar tomada; si dice AGENDADA, alguien ya la confirmo
 * y no hay nada que cobrar. Con un mensaje genérico, recepcion reintentaria.
 */
export class ConfirmacionDeReservaFueraDeEstadoError extends ConflictoDeEstadoError {
  constructor(readonly estadoActual: EstadoCita) {
    super(
      `La cita no esta pendiente de pago: su estado es ${estadoActual}. ` +
        'Solo una reserva pendiente admite confirmacion de adelanto',
    );
  }
}

/**
 * La clave de idempotencia existe, pero la registro otra persona (RN-07).
 *
 * POR QUE HACE FALTA ESTA COMPROBACION. La clave primaria de
 * `claves_idempotencia` es `(operacion, clave)` — NO incluye `usuario_id`. Esa
 * forma es correcta para la garantia que la tabla da: dos intentos con la misma
 * clave son el mismo intento, venga de donde venga. Pero tiene una consecuencia
 * que hay que cerrar en codigo: si al detectar la repeticion se devolviera el
 * `recurso_id` guardado sin mirar quien lo guardo, alguien que acertara la clave
 * de otro obtendria el identificador de una cita ajena. Es una fuga pequeña
 * —un UUID— pero gratuita de evitar.
 *
 * SE RESPONDE 409 Y NO 403, a diferencia de `ReservaParaOtroPacienteError`. No
 * es un intento de acceder al recurso de otro: es una colision de claves, y lo
 * que corresponde decirle al cliente es que reintente con una clave nueva. Un
 * 403 le diria que no tiene permiso para una operacion que si puede hacer.
 *
 * Tampoco revela de quien era la clave, por la razon de la cabecera de este
 * archivo: el mensaje no confirma la existencia de nada ajeno.
 */
export class ClaveDeIdempotenciaDeOtroUsuarioError extends ConflictoDeEstadoError {
  constructor() {
    super(
      'Esa clave de idempotencia ya fue utilizada. Reintente con una clave nueva',
    );
  }
}

/**
 * La cita apunta a un tratamiento que ya no esta en el catalogo.
 *
 * Sin precio base no hay 30% que calcular, asi que la confirmacion no puede
 * continuar: inventar un importe seria escribir un numero sin respaldo en un
 * libro inmutable. Es `RecursoNoEncontrado` —404— y no un 409, porque lo que
 * falta es una fila, no un estado compatible.
 */
export class PrecioDeTratamientoNoDisponibleError extends RecursoNoEncontradoError {
  constructor() {
    super('No se pudo determinar el precio del tratamiento de esta cita');
  }
}

/**
 * Un paciente intenta confirmar el pago de su propia reserva.
 *
 * NO ESTA ABIERTO AL PACIENTE, y es la regla economica entera de RN-06: el
 * adelanto existe como barrera contra el acaparamiento de agenda, y una barrera
 * que el propio interesado puede declarar satisfecha no es una barrera. La
 * verificacion del QR es un acto de recepcion.
 *
 * `OperacionNoPermitida` —403 con mensaje visible, no 404— porque el paciente SI
 * puede ver esa cita: ocultarsela aqui le haria creer que su reserva desaparecio.
 * Lo que necesita saber es que el cobro lo valida la clinica.
 */
export class ConfirmacionDePagoNoPermitidaError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'La confirmacion del adelanto la realiza el personal de recepcion tras verificar el pago',
    );
  }
}

/**
 * La sesion de triaje que se quiere vincular no existe, o no es del paciente de
 * la cita.
 *
 * LOS DOS CASOS DAN EL MISMO 404 A PROPOSITO. Distinguir «no existe» de «es de
 * otro paciente» le confirmaria a quien prueba identificadores que ese triaje
 * existe y pertenece a alguien (IDOR, ASVS V4.1.1).
 *
 * Por que importa desde el 2026-10-08: el odontologo ve el triaje a traves de la
 * cita. Vincular el de otra persona pondria su orientacion clinica en una
 * consulta ajena.
 */
export class TriajeDeCitaNoEncontradoError extends RecursoNoEncontradoError {
  constructor() {
    super('La sesion de triaje indicada no existe para este paciente');
  }
}

/**
 * Se intento pasar una reserva a AGENDADA por el cambio de estado generico.
 *
 * ESA PUERTA ESTABA ABIERTA DESDE LA FASE 4 y quedo anotada como riesgo: la
 * maquina de estados admite RESERVADA -> AGENDADA porque es el salto que da la
 * confirmacion de pago, y `PATCH /citas/:id/estado` usa la misma maquina. Asi que
 * cualquier cliente podia agendar una reserva SIN asiento en el ledger, que es
 * justo lo que RN-07 prohibe.
 *
 * El unico camino es `PATCH /citas/:id/confirmacion-de-pago`, que registra la
 * clave de idempotencia, asienta el adelanto y cambia el estado en una sola
 * transaccion. 409 porque la peticion esta bien formada; lo que falla es que ese
 * salto, desde aqui, no se puede dar.
 */
export class AgendarReservaSinPagoError extends ConflictoDeEstadoError {
  constructor() {
    super(
      'Una reserva solo pasa a AGENDADA al confirmar su pago: use la confirmacion de pago',
    );
  }
}
