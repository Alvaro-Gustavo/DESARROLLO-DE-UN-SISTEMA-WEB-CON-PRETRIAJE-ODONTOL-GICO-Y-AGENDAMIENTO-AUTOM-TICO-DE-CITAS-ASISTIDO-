import {
  ConflictoDeEstadoError,
  OperacionNoPermitidaError,
  RecursoNoEncontradoError,
  ValorInvalidoError,
} from '../../../../shared/domain/errors/domain.error';
import { EstadoCita } from '../../../citas/domain/value-objects/estado-cita.vo';
import { PoliticaDeReprogramacion } from '../value-objects/politica-de-reprogramacion';

/**
 * Errores del tramite de reprogramacion (RN-12, RN-13).
 *
 * LA ELECCION DE CATEGORIA DECIDE SI EL PACIENTE PUEDE LEER EL MENSAJE, y por eso
 * cada clase lleva escrito su motivo. `AllExceptionsFilter` solo deja pasar el
 * texto del dominio en **403** y **503**; un 404 y un 409 se sustituyen por un
 * mensaje de categoria. Asi que la categoria no es taxonomia: es la diferencia
 * entre decirle a alguien que le faltan horas y decirle «La operacion entra en
 * conflicto con el estado actual del recurso».
 */

/**
 * La cita no existe, o existe y no es del solicitante.
 *
 * UNA SOLA CLASE PARA LOS DOS CASOS, Y ES LA DEFENSA CONTRA EL IDOR. Si «no
 * existe» y «no es tuya» dieran respuestas distinguibles, un paciente podria
 * recorrer identificadores y averiguar cuales corresponden a citas reales de
 * otras personas — que es exactamente lo que ASVS V4.1.1 pide impedir. El 404 es
 * la respuesta correcta a las dos preguntas porque, para quien pregunta, las dos
 * tienen la misma respuesta: esa cita no es nada suyo.
 *
 * Es la misma doctrina que `ListarCitasUseCase` aplica al leer y que
 * `ReservaParaOtroPacienteError` matiza al escribir.
 */
export class CitaParaReprogramarNoEncontradaError extends RecursoNoEncontradoError {
  constructor() {
    super('La cita indicada no existe o no corresponde al solicitante');
  }
}

/**
 * El estado actual de la cita no admite reprogramacion.
 *
 * **409 Y NO 403**, al contrario que los dos de abajo. Este rechazo es casi
 * siempre una CARRERA: el portal tenia la cita cacheada como AGENDADA y mientras
 * el paciente escribia el motivo, recepcion la cancelo o el dia llego y paso. No
 * es que la accion le este prohibida: es que el recurso ya no esta donde el
 * cliente creia.
 *
 * El precio de esa correccion semantica es que el filtro global le quita el
 * mensaje, asi que el paciente ve un texto generico. El `estadoActual` viaja en
 * la propiedad para que quede en el log con `traceId`, que es donde sirve para
 * diagnosticar. Es la misma situacion —y la misma deuda transversal ya
 * registrada— que `ConfirmacionDeReservaFueraDeEstadoError`.
 */
export class CitaNoReprogramableError extends ConflictoDeEstadoError {
  constructor(readonly estadoActual: EstadoCita) {
    super(
      `Una cita en estado ${estadoActual} no se puede reprogramar: ` +
        'solo una cita agendada o confirmada admite el tramite',
    );
  }
}

/**
 * Faltan menos de 24 h para el inicio (el plazo que RN-14 presupone).
 *
 * **403, Y LA ELECCION ES EL PUNTO DE ESTA CLASE.** Un 409 habria sido defendible
 * en lo semantico —es una precondicion sobre el estado del mundo— pero habria
 * borrado el mensaje, y aqui el mensaje ES la funcion del error: decirle al
 * paciente cuantas horas faltan y que haga en su lugar. Sin eso recibe «conflicto
 * con el estado actual del recurso» y la unica salida que le queda es llamar por
 * telefono, que es precisamente lo que RN-12 intenta eliminar.
 *
 * Y encaja con el criterio escrito en `OperacionNoPermitidaError`: el 403 es para
 * cuando el solicitante YA SABE que el recurso existe porque es suyo. Es su
 * propia cita; no hay nada que ocultarle.
 *
 * EL MENSAJE NO LLEVA LA FECHA DE LA CITA. El paciente ya la tiene en pantalla, y
 * un texto de error es el peor sitio para repetir un dato que el portal muestra
 * mejor. Lleva las horas que faltan, que es lo que no puede calcular de un vistazo.
 */
export class ReprogramacionFueraDePlazoError extends OperacionNoPermitidaError {
  constructor(readonly horasRestantes: number) {
    super(
      `Una reprogramacion necesita al menos ${PoliticaDeReprogramacion.ANTICIPACION_MINIMA_HORAS} h de anticipacion ` +
        `y faltan ${Math.max(0, Math.floor(horasRestantes))} h para su cita. ` +
        'Comuniquese con el consultorio para ver si es posible atenderle',
    );
  }
}

/**
 * RN-13: la cita ya se movio el maximo de veces.
 *
 * **403 por el mismo motivo que el anterior**: es un hecho estable sobre su propia
 * cita y el mensaje es lo unico accionable. Decir «ya la ha reprogramado dos
 * veces» cierra la conversacion; un 409 generico la abre.
 *
 * ESTO NO SUSTITUYE AL CHECK DE LA BASE. `chk_limite_reprogramaciones` sigue
 * siendo la garantia —el contador no puede pasar de 2 por ninguna via, incluida
 * una futura pantalla de recepcion que olvide comprobarlo—. Lo que esta clase
 * aporta es que el paciente se entere ANTES, con una frase en vez de un 500 del
 * motor.
 */
export class LimiteDeReprogramacionesAlcanzadoError extends OperacionNoPermitidaError {
  constructor(readonly vecesReprogramada: number) {
    super(
      `Esta cita ya se reprogramo ${vecesReprogramada} ` +
        `${vecesReprogramada === 1 ? 'vez' : 'veces'}, que es el maximo permitido. ` +
        'Comuniquese con el consultorio',
    );
  }
}

/**
 * Ya hay una solicitud pendiente para esa cita.
 *
 * LA DETECTA EL MOTOR, NO UN `SELECT` PREVIO. `idx_solicitud_reprog_una_pendiente`
 * es un indice unico parcial sobre `cita_id WHERE estado = 'PENDIENTE'`, asi que
 * la segunda insercion falla y el adaptador traduce la violacion. Comprobar antes
 * con una consulta dejaria la ventana de carrera de siempre: dos peticiones que
 * consultan, ninguna encuentra nada, las dos insertan, y recepcion coordina dos
 * veces el mismo cambio con el odontologo.
 *
 * Es el mismo patron que el `EXCLUDE` para el solapamiento y que la clave primaria
 * de `claves_idempotencia` para el doble cobro: **la garantia la da PostgreSQL**.
 *
 * 409: es un duplicado, la categoria le corresponde de lleno. El mensaje se pierde
 * y aqui duele menos — el portal sabe que acaba de mandar una solicitud y puede
 * decir «ya tiene una en curso» sin que el servidor se lo recuerde.
 */
export class SolicitudDeReprogramacionDuplicadaError extends ConflictoDeEstadoError {
  constructor() {
    super(
      'Esta cita ya tiene una solicitud de reprogramacion pendiente de resolver',
    );
  }
}

/**
 * Quien pide no tiene ficha de paciente.
 *
 * Es la distincion ROL / PERFIL que documenta `PerfilPacientePort`: una cuenta con
 * rol PACIENTE puede existir antes de que recepcion le abra el expediente. Sin
 * ficha no hay citas, asi que no hay nada que reprogramar.
 *
 * 403 con mensaje, porque es informacion sobre su propia cuenta y lo accionable es
 * concreto: que pase por recepcion.
 */
export class SolicitanteSinFichaDePacienteError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Su cuenta todavia no tiene una ficha de paciente asociada. Pase por recepcion para abrirla',
    );
  }
}

/**
 * El tramite indicado no existe.
 *
 * 404 SIN MATICES, a diferencia del error de la cita: aqui no hay IDOR que
 * cerrar, porque solo recepcion y SUPERADMIN llegan a este endpoint y su alcance
 * es toda la clinica. No existe la pregunta «es tuya?» que obligaba a confundir
 * las dos respuestas.
 */
export class SolicitudDeReprogramacionNoEncontradaError extends RecursoNoEncontradoError {
  constructor() {
    super('La solicitud de reprogramacion indicada no existe');
  }
}

/**
 * Otro resolvio el tramite primero.
 *
 * ES LA CARRERA REAL DE ESTA MITAD DE LA FASE: dos recepcionistas con la bandeja
 * abierta, las dos pulsan sobre la misma solicitud. Sin esta deteccion, la
 * segunda aprobacion crearia una SEGUNDA cita nueva —dos franjas ocupadas para un
 * mismo tramite— y sobrescribiria `cita_nueva_id`, dejando la primera cita
 * huerfana y sin forma de localizarla.
 *
 * NO SE DETECTA CON UN `SELECT` PREVIO. Se detecta porque el `UPDATE` lleva
 * `estado = 'PENDIENTE'` en su propio `WHERE`: si afecta a cero filas, alguien se
 * adelanto. Mismo patron que la confirmacion de pago de la fase 4, y por la misma
 * razon — un `SELECT` deja la ventana entre leer y escribir.
 *
 * 409: es un conflicto de estado de libro. El mensaje se pierde por el filtro
 * global, y aqui duele poco: la bandeja se recarga y la solicitud ya aparece
 * resuelta con el nombre de quien la resolvio.
 */
export class SolicitudYaResueltaError extends ConflictoDeEstadoError {
  constructor() {
    super(
      'Esta solicitud ya fue resuelta por otra persona. Recargue la bandeja para ver como quedo',
    );
  }
}

/**
 * La franja nueva ya esta ocupada para ese odontologo.
 *
 * LA DETECTA EL `EXCLUDE USING gist`, no una consulta de disponibilidad. Se podria
 * preguntar antes al motor de disponibilidad —y seria util para que recepcion
 * elija— pero preguntar no es garantizar: entre la consulta y la insercion cabe
 * otra cita. La garantia es el constraint, igual que en el agendamiento normal.
 *
 * SE TRADUCE EN EL ADAPTADOR porque el rechazo del motor llega como un error
 * crudo de Prisma; si se escapara, el filtro global lo clasificaria como
 * desconocido y recepcion recibiria un 500 al intentar mover una cita a una hora
 * ocupada, que es un caso perfectamente previsto.
 */
export class FranjaNuevaOcupadaError extends ConflictoDeEstadoError {
  constructor() {
    super(
      'La franja elegida ya esta ocupada para ese odontologo. Coordine otra hora con el',
    );
  }
}

/**
 * El motor abortó la operacion por un conflicto de concurrencia.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * ESTA CLASE EXISTE PORQUE UNA PRUEBA LA DESCUBRIO, Y LA CAUSA MERECE LEERSE
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Al probar dos aprobaciones SIMULTANEAS hacia la misma franja, una de las dos
 * fallaba con **SQLSTATE 40P01, «deadlock detected»** en vez del 23P01 del
 * EXCLUDE — y como el adaptador solo traducia el 23P01, recepcion recibia un
 * **500** donde el caso estaba perfectamente previsto. Fallaba una ejecucion de
 * cada dos.
 *
 * El motivo es la mecanica del propio EXCLUDE y no un error de orden: PostgreSQL
 * **inserta primero** la entrada en el indice GiST y **despues** busca conflictos,
 * esperando a cualquier entrada no confirmada que solape. Con dos inserciones
 * concurrentes en la misma franja, cada una ya puso su entrada y cada una espera a
 * la otra: espera mutua, que el motor resuelve matando a una.
 *
 * O sea: el `EXCLUDE` garantiza que no haya doble reserva —eso nunca estuvo en
 * duda— pero bajo concurrencia real el perdedor puede salir por 40P01 en vez de
 * por 23P01. Son dos formas del mismo hecho y las dos tienen que acabar en un 409.
 *
 * 409 Y NO 500, y la diferencia es practica: un 500 le dice a recepcion «el
 * servidor se rompio», cuando lo correcto es volver a intentarlo. El mensaje lo
 * dice.
 *
 * `POST /citas` tenia la misma exposicion y se corrigio el 2026-10-08 con el
 * mismo bloqueo, ahora compartido en `agenda-concurrente.ts`; su equivalente es
 * `ConflictoDeConcurrenciaEnCitasError`.
 */
export class ConflictoDeConcurrenciaEnAgendaError extends ConflictoDeEstadoError {
  constructor() {
    super(
      'Otra operacion sobre la agenda de ese odontologo se cruzo con esta. Vuelva a intentarlo',
    );
  }
}

/**
 * Se intenta aprobar sin decir a que hora se mueve la cita.
 *
 * POR QUE ESTE DATO VIENE EN LA RESOLUCION Y NO EN LA SOLICITUD. La tabla
 * `solicitudes_reprogramacion` **no tiene columna para la franja deseada**, y esa
 * ausencia es el modelo, no una carencia: el paciente expone un MOTIVO, no
 * propone un horario. Quien conoce la agenda del odontologo es recepcion, y la
 * franja se fija cuando ella coordina — que es literalmente el reparto de RN-12.
 *
 * Si el paciente propusiera hora, el sistema tendria que aceptar o rechazar su
 * propuesta, y entonces el tramite seria una negociacion de ida y vuelta en vez
 * de «explique el problema y le llamamos».
 *
 * 400 por `ValorInvalidoError`: es una peticion mal formada, no un conflicto.
 */
export class FranjaNuevaNoDeclaradaError extends ValorInvalidoError {
  constructor() {
    super(
      'Para aprobar una reprogramacion hay que indicar la nueva fecha y hora de inicio',
    );
  }
}

/*
  ---------------------------------------------------------------------------
  POR QUE NO HAY UN ERROR -NI UN ASIENTO- PARA EL TRASLADO DEL ADELANTO
  ---------------------------------------------------------------------------

  RN-13 dice que «el adelanto se traslada integro». Eso suena a una operacion
  financiera y no lo es: **el dinero no se mueve, se mueve la cita**. El paciente
  pago un 30% al consultorio y sigue pagado; lo unico que cambia es a que hora le
  atienden.

  Por tanto NO se asienta nada, y asentar algo seria un error con consecuencias:

    UNA REVERSION (REEMBOLSO) SERIA FALSA. `transacciones_financieras` es
    append-only -hay trigger que rechaza UPDATE y DELETE con SQLSTATE 23001- asi
    que un asiento equivocado no se corrige, se compensa, y quedan los dos para
    siempre. Un REEMBOLSO significa que la clinica devolvio el dinero. No lo
    devolvio. El extracto del paciente mostraria una devolucion que nunca ocurrio
    y, peor, el saldo volveria a reflejar una deuda del 30% que ya esta cubierta.

    UN PAR REVERSION + NUEVO CARGO TAMPOCO. Cuadraria el saldo, pero dejaria dos
    movimientos inventados en un libro inmutable por un hecho -cambiar una hora-
    que no es economico. Y `monto` tendria que recalcularse desde el precio
    ACTUAL del catalogo, asi que si el tratamiento hubiera subido de precio entre
    el cobro y la reprogramacion, el «traslado integro» dejaria de ser integro.

  EL ASIENTO ORIGINAL SE QUEDA DONDE ESTA: su `cita_id` apunta a la cita de
  ORIGEN, que tras aprobar queda CANCELADA. Y eso es exactamente lo que la fase 1
  diseno, segun el comentario de la propia columna:

      `citas.cita_origen_id` - «cita de la que esta procede por reprogramacion.
      Permite seguir el traslado del adelanto por la cadena completa sin
      recalcularlo.»

  Es decir: desde la cita nueva se camina la cadena hacia atras y se encuentra el
  asiento. El saldo del paciente no se altera en ningun momento, porque el ledger
  es por PACIENTE (`paciente_id`) y el adelanto nunca sale de su cuenta.

  Y la cadena no se puede romper: `transacciones_financieras.cita_id` es
  `ON DELETE RESTRICT`, asi que la cita de origen no se puede borrar mientras su
  asiento exista.

  ---------------------------------------------------------------------------
  EL RIESGO QUE ESTO DEJA ABIERTO, Y QUE HAY QUE LEER ANTES DE HACER REEMBOLSOS
  ---------------------------------------------------------------------------

  La cita de origen queda CANCELADA porque el enum `estado_cita` no tiene un
  estado REPROGRAMADA, y CANCELADA es el unico -con EXPIRADA- que libera la franja
  en el predicado del EXCLUDE. Consecuencia: una cita cancelada CON un adelanto
  pagado detras es, estructuralmente, indistinguible de una cancelacion normal.

  Cuando se implementen RN-08 y RN-11 (reembolsos), un flujo que razone «cita
  CANCELADA con pago => procede devolver» **devolveria un adelanto que en realidad
  se traslado**, y el paciente cobraria dos veces el mismo 30%. La forma de
  distinguirlo existe y es barata: una cita de origen reprogramada **tiene
  sucesora**, o sea hay otra fila con `cita_origen_id` apuntandola, y la solicitud
  aprobada la referencia en `cita_nueva_id`. Quien escriba el reembolso tiene que
  comprobarlo.

  Queda anotado aqui, en el codigo, y no solo en el vault: es donde lo leera quien
  escriba ese flujo.
*/
