import {
  ConflictoDeEstadoError,
  OperacionNoPermitidaError,
  RecursoNoEncontradoError,
  ValorInvalidoError,
} from '../../../../shared/domain/errors/domain.error';
import {
  SignoExigido,
  TipoMovimientoFinanciero,
} from '../value-objects/tipo-movimiento.vo';

/**
 * Errores de dominio del ledger financiero.
 *
 * Extienden las categorias compartidas, asi que AllExceptionsFilter ya sabe
 * traducirlos a 404, 409, 400 y 403 sin tocarlo.
 *
 * NOTA SOBRE LOS MENSAJES, la misma que dejo escrita Presupuestos: el filtro
 * global sustituye por "Solicitud invalida" el texto de cualquier DomainError
 * que no sea OperacionNoPermitidaError. Por eso las reglas que el usuario PUEDE
 * corregir —el formato del monto, el signo, la referencia obligatoria— se
 * validan TAMBIEN en el DTO, donde el ValidationPipe si deja pasar el texto.
 */

export class TransaccionNoEncontradaError extends RecursoNoEncontradoError {
  constructor() {
    super('Transaccion financiera no encontrada');
  }
}

/**
 * El paciente, la cita o el usuario que registra no existen.
 *
 * ORIGEN REAL: SQLSTATE 23503 (foreign_key_violation), que Prisma expone como
 * P2003. Las cuatro claves foraneas de la tabla son ON DELETE RESTRICT.
 *
 * NO distingue cual fallo, igual que sus hermanas de Citas, Fichas Clinicas y
 * Presupuestos: el mensaje generico evita confirmar la existencia de ids ajenos.
 */
export class ReferenciaDeTransaccionNoEncontradaError extends RecursoNoEncontradoError {
  constructor() {
    super('El paciente o la cita indicados no existen');
  }
}

/**
 * Se intento modificar o borrar una fila del ledger.
 *
 * ES EL ERROR QUE DA SENTIDO AL MODULO. No lo lanza una validacion de la
 * aplicacion: lo traduce el adaptador desde el SQLSTATE 23001
 * (restrict_violation) con el que responden `trg_bloquear_update_ledger` y
 * `trg_bloquear_truncate_ledger`. Es decir, la garantia no depende de que este
 * codigo se acuerde de comprobar nada — depende del motor, que rechaza la
 * sentencia venga de donde venga.
 *
 * Que exista esta clase no significa que la aplicacion intente esas mutaciones:
 * el puerto del repositorio ni siquiera declara metodos para hacerlo. Existe
 * para que, si alguna vez una via inesperada lo intentara, el fallo llegue
 * explicado en vez de como un 500 opaco.
 *
 * Es 409 y no 400: la peticion no esta mal formada, choca con una propiedad del
 * sistema (ASVS V1.2.2).
 */
export class MutacionDeLedgerDenegadaError extends ConflictoDeEstadoError {
  constructor() {
    super(
      'El ledger financiero es inmutable: un movimiento registrado no se ' +
        'modifica ni se borra. Para rectificarlo, registre un movimiento de ' +
        'tipo AJUSTE que lo referencie.',
    );
  }
}

/**
 * El signo del monto no corresponde al tipo de movimiento.
 *
 * Ver la convencion completa en tipo-movimiento.vo.ts: el saldo es lo que el
 * paciente debe, asi que un CARGO suma y un PAGO resta.
 */
export class SignoDeMovimientoInvalidoError extends ValorInvalidoError {
  constructor(
    public readonly tipo: TipoMovimientoFinanciero,
    public readonly exigido: SignoExigido,
  ) {
    const explicacion =
      exigido === SignoExigido.POSITIVO
        ? `Un ${tipo} aumenta lo que el paciente debe, asi que su monto debe ser positivo`
        : `Un ${tipo} reduce lo que el paciente debe, asi que su monto debe ser negativo`;

    super(explicacion);
  }
}

/** Un AJUSTE sin origen es un numero sin explicacion (hallazgo H-06). */
export class AjusteSinOrigenError extends ValorInvalidoError {
  constructor() {
    super(
      'Un movimiento de tipo AJUSTE debe referenciar la transaccion que corrige',
    );
  }
}

/**
 * Un CARGO o un PAGO llego apuntando a otra transaccion.
 *
 * Son asientos de origen: no corrigen nada anterior. Un movimiento que si lo
 * hace es un AJUSTE, y debe declararse como tal para que el rastro contable
 * quede etiquetado correctamente.
 */
export class ReferenciaAOrigenNoAdmitidaError extends ValorInvalidoError {
  constructor(public readonly tipo: TipoMovimientoFinanciero) {
    super(
      `Un movimiento de tipo ${tipo} no corrige a ninguno anterior y no puede ` +
        'referenciar otra transaccion. Si su intencion es rectificar, registre ' +
        'un AJUSTE.',
    );
  }
}

/**
 * El AJUSTE apunta a una transaccion de OTRO paciente.
 *
 * ES LA REGLA MAS IMPORTANTE DEL MODULO Y NO LA PROTEGE NINGUNA RESTRICCION DEL
 * MOTOR. La clave foranea garantiza que `transaccion_corregida_id` existe, pero
 * no que pertenezca al mismo paciente que el ajuste. Sin esta comprobacion, un
 * AJUSTE podria descontar de la cuenta de un paciente citando como origen el
 * cargo de otro: dos cuentas descuadradas y un rastro que parece correcto
 * porque todas las claves resuelven.
 *
 * Se comprueba en el caso de uso, que es quien puede leer ambas filas.
 *
 * Es 404 y no 403, siguiendo la regla del nucleo compartido: si respondiera 403
 * confirmaria que ese id existe y de quien es, que es justo lo que busca quien
 * enumera identificadores ajenos (ASVS V4.1.1).
 */
export class TransaccionCorregidaNoEncontradaError extends RecursoNoEncontradoError {
  constructor() {
    super(
      'La transaccion que se pretende corregir no existe para este paciente',
    );
  }
}

/**
 * Quien pide la operacion no tiene acceso a la informacion financiera.
 *
 * Ver visibilidad.ts: el conjunto es MAS ESTRECHO que el comercial de
 * Presupuestos, y ese es el punto.
 */
export class ConsultaFinancieraNoPermitidaError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Su rol no tiene acceso a la informacion financiera de los pacientes',
    );
  }
}

/** Quien pide la operacion no puede registrar cobros ni pagos. */
export class RegistroFinancieroNoPermitidoError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Su rol no puede registrar movimientos financieros. El cobro y su ' +
        'registro corresponden a recepcion y a administracion.',
    );
  }
}

/**
 * Quien pide el AJUSTE no puede emitirlo.
 *
 * Se distingue de RegistroFinancieroNoPermitidoError aunque ambos sean 403: un
 * recepcionista SI registra cobros y NO emite ajustes, y colapsar los dos
 * mensajes le diria que no puede hacer algo que si hace a diario.
 */
export class AjusteNoPermitidoError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Solo un administrador puede registrar un movimiento de AJUSTE: es la ' +
        'unica operacion que rectifica el ledger y queda bajo supervision.',
    );
  }
}

/**
 * El estado de cuenta y el registro de abonos son de RECEPCION y solo de
 * recepcion (2026-10-11): quien cobra en mostrador. Ver `estado-de-cuenta`.
 */
export class EstadoDeCuentaNoPermitidoError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'El estado de cuenta y el registro de abonos corresponden a recepcion',
    );
  }
}
