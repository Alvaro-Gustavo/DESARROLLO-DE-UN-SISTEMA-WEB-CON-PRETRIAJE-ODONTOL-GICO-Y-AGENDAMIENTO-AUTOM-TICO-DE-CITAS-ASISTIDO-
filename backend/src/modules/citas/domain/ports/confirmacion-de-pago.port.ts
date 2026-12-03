import { EstadoCita } from '../value-objects/estado-cita.vo';

export const CONFIRMACION_DE_PAGO_REPOSITORY = Symbol(
  'CONFIRMACION_DE_PAGO_REPOSITORY',
);

/**
 * Lo que hay que escribir para que una reserva pase a cita firme.
 *
 * Todas las DECISIONES vienen ya tomadas: el estado destino lo valido la maquina
 * de estados del dominio, el monto lo calculo `AdelantoDeReserva`, la identidad
 * la resolvio el caso de uso. Este puerto no decide nada — solo garantiza que
 * las tres escrituras ocurran juntas o ninguna.
 */
export interface DatosConfirmacionDePago {
  /** Operacion + clave forman la clave primaria de `claves_idempotencia`. */
  readonly operacion: string;
  readonly clave: string;
  /** Quien confirma. Se guarda en la clave y se asienta como `registradoPor`. */
  readonly usuarioId: string;

  readonly citaId: string;
  readonly pacienteId: string;
  readonly estadoDestino: EstadoCita;

  /**
   * Monto con signo para el ledger, o `null` si no hay asiento que escribir.
   *
   * `null` es el caso del tratamiento de precio cero: el adelanto es 0.00 y
   * `transacciones_financieras_monto_check` prohibe asientos de importe cero,
   * asi que la confirmacion avanza el estado sin tocar el libro. Dejarlo
   * explicito en el tipo obliga a quien implemente el puerto a contemplarlo, en
   * vez de descubrirlo como un 23514 en produccion.
   */
  readonly montoAdelanto: string | null;
  readonly precioConfirmado: string;
  readonly adelantoConfirmado: string;
}

/**
 * Como acabo el intento.
 *
 * `repetida` distingue las dos respuestas legitimas, y el llamante las traduce a
 * codigos HTTP distintos: 200 para la repeticion, 200 tambien para la primera
 * —el recurso ya existia, no se crea nada— pero con el aviso de que no se
 * ejecuto nada nuevo. Lo que NUNCA produce es un error: un reintento que recibe
 * un 409 obliga al cliente a distinguir «ya estaba hecho» de «no se pudo
 * hacer», y es justo esa ambiguedad la que RN-07 existe para quitar.
 */
export interface ResultadoConfirmacion {
  /** true si la clave ya existia: este intento no escribio nada. */
  readonly repetida: boolean;
  /** La cita afectada. En una repeticion, la que produjo el intento original. */
  readonly citaId: string;
  /** El asiento del ledger, si lo hubo. */
  readonly transaccionId: string | null;
}

/**
 * Puerto de la confirmacion de pago: las tres escrituras, atomicas (RN-06, RN-07).
 *
 * POR QUE ES UN SOLO METODO Y NO TRES PUERTOS. La tentacion natural es separar
 * —un puerto para la clave de idempotencia, otro para el ledger, otro para el
 * estado— porque son tres conceptos distintos. No se puede: la garantia que
 * RN-07 pide es que las tres ocurran JUNTAS. Con tres puertos y tres adaptadores
 * habria tres transacciones, y una caida entre la primera y la segunda dejaria la
 * clave registrada sin cobro: el reintento del cliente veria «ya hecho» y el
 * paciente tendria una cita confirmada que nadie pago. Con un metodo, la
 * atomicidad es del motor.
 *
 * POR QUE NO ES UN INTERCEPTOR DE NEST, que seria la forma habitual de resolver
 * idempotencia en HTTP. Un interceptor corre ANTES y DESPUES del manejador, no
 * DENTRO de su transaccion. Eso deja dos agujeros que ninguna cantidad de codigo
 * en el interceptor cierra:
 *
 *   1. CARRERA. Dos peticiones simultaneas con la misma clave consultan la tabla,
 *      las dos no encuentran nada, las dos pasan, las dos cobran. El intervalo
 *      entre el SELECT del interceptor y el INSERT del manejador es exactamente
 *      la ventana que un doble clic produce.
 *   2. ATOMICIDAD PARCIAL. Si el interceptor registra la clave al terminar bien,
 *      una caida despues del cobro y antes de registrarla permite un segundo
 *      cobro. Si la registra al empezar, una caida despues de registrarla y antes
 *      del cobro bloquea para siempre un cobro que nunca ocurrio.
 *
 * La unica forma sin ventana es que el INSERT de la clave sea una escritura mas
 * de la misma transaccion, y que la deteccion de la repeticion sea la violacion
 * de clave primaria que el motor devuelve. Es decir: la garantia la da
 * PostgreSQL, igual que el EXCLUDE da la de no solapamiento. Mismo patron, misma
 * razon — y es por eso que esta operacion vive en un puerto de persistencia y no
 * en la capa HTTP.
 */
export interface ConfirmacionDePagoPort {
  /**
   * ¿Esta clave ya se uso? Consulta de SOLO LECTURA.
   *
   * Devuelve el resultado del intento original, o `null` si nunca se vio.
   *
   * POR QUE EXISTE ADEMAS DE `confirmar`. La repeticion tiene que
   * CORTOCIRCUITAR toda la logica posterior, incluida la comprobacion de estado.
   * Si no, el segundo intento del mismo doble clic encontraria la cita ya
   * AGENDADA y respondería 409 — y el cliente no podria distinguir «ya estaba
   * cobrado, todo bien» de «no se pudo cobrar», que es exactamente la ambiguedad
   * que RN-07 existe para eliminar.
   *
   * Es una lectura y no una garantia: la carrera entre dos peticiones
   * simultaneas la sigue resolviendo `confirmar` contra la clave primaria. Esto
   * atiende el caso comun —el reintento que llega segundos u horas despues— sin
   * abrir una transaccion.
   *
   * Lanza `ClaveDeIdempotenciaDeOtroUsuarioError` si la clave existe pero la
   * registro otro usuario: ver la nota de ese error.
   */
  buscarResultado(
    operacion: string,
    clave: string,
    usuarioId: string,
  ): Promise<ResultadoConfirmacion | null>;

  /**
   * Registra la clave, asienta el adelanto y avanza el estado, o nada.
   *
   * Si la clave ya existia para esa operacion, NO escribe: devuelve
   * `repetida: true` con el recurso de la ejecucion original.
   *
   * Lanza `ClaveDeIdempotenciaDeOtroUsuarioError` si la clave existe pero la
   * registro otro usuario — ver la nota de ese error: la clave primaria de la
   * tabla no incluye `usuario_id`, asi que sin esta comprobacion un usuario
   * podria obtener el `recurso_id` de otro adivinando su clave.
   *
   * Lanza `CitaNoEncontradaError` si la cita desaparecio entre la lectura del
   * caso de uso y la escritura, y `ConfirmacionDeReservaFueraDeEstadoError` si
   * para entonces ya no estaba RESERVADA — que es la carrera real entre recepcion
   * y el barrido de expiracion.
   */
  confirmar(datos: DatosConfirmacionDePago): Promise<ResultadoConfirmacion>;
}
