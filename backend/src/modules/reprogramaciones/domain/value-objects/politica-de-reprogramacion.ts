import { EstadoCita } from '../../../citas/domain/value-objects/estado-cita.vo';

/**
 * Si una cita admite que su paciente pida reprogramarla (RN-12, RN-13).
 *
 * TRES CONDICIONES, Y NINGUNA ES NEGOCIABLE EN EL CASO DE USO. Viven aqui juntas
 * porque evaluarlas por separado invita a que un endpoint nuevo compruebe dos de
 * las tres: el patron ya conocido del sistema, donde la segunda copia de una
 * regla se queda atras.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * NO HAY ZONA HORARIA EN ESTE CALCULO, Y ES LA PROPIEDAD MAS IMPORTANTE DEL VO
 * ────────────────────────────────────────────────────────────────────────────
 *
 * El plazo se decide restando dos INSTANTES: `ahora` y el inicio de la cita. Un
 * instante no tiene zona — es un punto en la linea del tiempo, y la columna que
 * lo guarda es `TIMESTAMPTZ`, que almacena exactamente eso. La resta en
 * milisegundos da el mismo numero ejecutandose en La Paz, en Madrid o en un
 * contenedor con `TZ=UTC`.
 *
 * Por eso **NO se usa `FechaLocal`**, que es el value object con el que la rejilla
 * de disponibilidad trabaja. `FechaLocal` representa un DIA del calendario, y un
 * dia si depende de la zona: «el 7 de octubre» empieza en momentos distintos en
 * sitios distintos. Convertir a fecha local para despues restar introduciria
 * precisamente el error que se quiere evitar — dos ejecuciones del mismo codigo,
 * con el mismo reloj, dando veredictos distintos segun la variable `TZ` del
 * proceso.
 *
 * Dicho al reves: la ausencia de zona horaria no se consigue teniendo cuidado,
 * se consigue no convirtiendo nunca a calendario. Las pruebas lo fijan ejecutando
 * los casos limite con `TZ` distintas.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * EL BORDE EXACTO DE LAS 24 h: PERMITIDO
 * ────────────────────────────────────────────────────────────────────────────
 *
 * La regla, tal como la enuncia RN-09 para el acto analogo y como la presupone
 * RN-14 al llamarla «el plazo de 24 h», habla de **«con menos de 24 h»**. Una
 * cita que empieza en exactamente 24 h no esta a menos de 24 h, asi que se
 * permite: la comparacion es `>=`.
 *
 * ESTO SE APARTA DEL BORDE DE `RetencionDeReserva`, que rechaza a exactamente
 * 2 h, y la diferencia no es un descuido de ninguno de los dos. Alli el plazo no
 * se compara: se CONSTRUYE uno derivado, y a exactamente 2 h la ventana de pago
 * resultante mediria cero —«no quedaria plazo», dice su prueba—. Aqui no se
 * deriva ninguna ventana: se contesta una pregunta de anticipacion minima. Un
 * borde cerrado y uno abierto, cada uno por su mecanica.
 */

/** Estados desde los que una cita puede reprogramarse. */
export const ESTADOS_REPROGRAMABLES: readonly EstadoCita[] = [
  EstadoCita.AGENDADA,
  EstadoCita.CONFIRMADA,
] as const;

/**
 * Por que solo esos dos.
 *
 *   AGENDADA / CONFIRMADA  la cita es firme y futura: hay algo que mover.
 *
 *   RESERVADA   NO. Todavia no esta pagada y tiene reloj propio (RN-05). Pedir
 *               reprogramar una retencion no tiene sentido: basta dejarla
 *               expirar, o cancelarla, y reservar otra franja. Admitirlo daria
 *               una via para alargar la retencion indefinidamente sin pagar, que
 *               es justo lo que el barrido existe para impedir.
 *   CHECKIN /   NO. El paciente ya esta en la clinica o siendo atendido.
 *   EN_ATENCION
 *   Los cuatro  NO, y es el caso que mas importa cerrar: una cita COMPLETADA,
 *   terminales  CANCELADA, EXPIRADA o NO_ASISTIO ya se cerro. RN-14 da derecho a
 *               una reprogramacion tras una inasistencia, pero **ese derecho no
 *               se ejerce por aqui** — ver la nota de abajo.
 */

/** Motivo por el que la politica deniega. */
export enum MotivoDeRechazo {
  /** El estado actual no admite reprogramacion. */
  ESTADO_NO_REPROGRAMABLE = 'ESTADO_NO_REPROGRAMABLE',
  /** Faltan menos de 24 h para el inicio. */
  FUERA_DE_PLAZO = 'FUERA_DE_PLAZO',
  /** RN-13: ya se reprogramo el maximo de veces. */
  LIMITE_ALCANZADO = 'LIMITE_ALCANZADO',
}

export type Veredicto =
  | { readonly permitida: true }
  | { readonly permitida: false; readonly motivo: MotivoDeRechazo };

/**
 * Los motivos por los que recepcion puede ver denegada una APLICACION.
 *
 * ES UN SUBCONJUNTO DEL TIPO, no un comentario que lo diga. `evaluarAplicacion`
 * no comprueba el plazo, asi que `FUERA_DE_PLAZO` no puede salir de ahi — y
 * tiparlo asi lo vuelve **inexpresable** en vez de dejarlo como un caso que el
 * llamante tenga que tratar «por si acaso».
 *
 * La primera version de `ResolverReprogramacionUseCase` lo trataba agrupandolo
 * con el limite de RN-13, y eso habria producido un mensaje FALSO —«ya se movio
 * dos veces»— para un rechazo que no era ese. Con el tipo estrecho, el `switch`
 * es exhaustivo sobre dos casos y el compilador avisa si algun dia la politica
 * empieza a devolver un tercero.
 */
export type MotivoDeAplicacion =
  | MotivoDeRechazo.ESTADO_NO_REPROGRAMABLE
  | MotivoDeRechazo.LIMITE_ALCANZADO;

export type VeredictoDeAplicacion =
  | { readonly permitida: true }
  | { readonly permitida: false; readonly motivo: MotivoDeAplicacion };

/** Lo que la politica necesita saber de la cita. Nada mas. */
export interface CitaEvaluable {
  readonly estado: EstadoCita;
  readonly inicio: Date;
  /** `citas.veces_reprogramada`. */
  readonly vecesReprogramada: number;
}

export class PoliticaDeReprogramacion {
  /**
   * Anticipacion minima para pedir una reprogramacion.
   *
   * COINCIDE CON EL PLAZO DE CANCELACION TARDIA DE RN-09 y la coincidencia es
   * intencionada: cancelar y reprogramar son el mismo trastorno para la agenda
   * del odontologo —una franja que se queda vacia con poco margen para
   * reofertarla—, asi que no tendria defensa que una exigiera 24 h y la otra no.
   *
   * NO se importa la constante de RN-09 porque todavia no existe: la cancelacion
   * tardia esta sin implementar. Cuando se implemente, lo correcto es que las dos
   * salgan del mismo sitio, y una prueba debera vigilar que no se separen — el
   * mismo arreglo que ya existe entre `RetencionDeReserva.MARGEN_ANTES_MINUTOS` y
   * la anticipacion de la rejilla.
   */
  static readonly ANTICIPACION_MINIMA_HORAS = 24;

  /** RN-13: maximo de reprogramaciones por cita. Replica `chk_limite_reprogramaciones`. */
  static readonly MAXIMO_REPROGRAMACIONES = 2;

  private static readonly MS_POR_HORA = 3_600_000;

  /**
   * Evalua las tres condiciones y devuelve un veredicto.
   *
   * DEVUELVE UN VEREDICTO EN VEZ DE LANZAR, al contrario que la mayoria de los
   * value objects del sistema. El motivo es que los tres rechazos **no se
   * traducen al mismo codigo HTTP**, y esa traduccion es una decision de la capa
   * de aplicacion, no del dominio:
   *
   *   FUERA_DE_PLAZO y LIMITE_ALCANZADO  son hechos estables sobre la propia
   *       cita del paciente. El mensaje tiene que llegarle —«faltan menos de
   *       24 h», «ya la movio dos veces»— porque es lo unico accionable.
   *   ESTADO_NO_REPROGRAMABLE  es casi siempre una carrera: el cliente tenia la
   *       cita cacheada como AGENDADA y mientras tanto se cancelo. Es un
   *       conflicto de estado, no una prohibicion.
   *
   * Si este metodo lanzara, el dominio estaria eligiendo el codigo de estado por
   * la via de elegir la clase del error. Devolviendo el motivo, la decision queda
   * donde se puede justificar. Ver `SolicitarReprogramacionUseCase`.
   *
   * EL ORDEN DE LAS COMPROBACIONES IMPORTA, y es del hecho mas estable al menos
   * estable. Si una cita cancelada ademas estuviera fuera de plazo, se informa de
   * que esta cancelada: decirle «faltan menos de 24 h» a quien tiene una cita que
   * ya no existe le haria llamar al consultorio para pedir algo imposible.
   */
  static evaluar(cita: CitaEvaluable, ahora: Date): Veredicto {
    if (!ESTADOS_REPROGRAMABLES.includes(cita.estado)) {
      return {
        permitida: false,
        motivo: MotivoDeRechazo.ESTADO_NO_REPROGRAMABLE,
      };
    }

    if (cita.vecesReprogramada >= PoliticaDeReprogramacion.MAXIMO_REPROGRAMACIONES) {
      return { permitida: false, motivo: MotivoDeRechazo.LIMITE_ALCANZADO };
    }

    if (!PoliticaDeReprogramacion.hayPlazoSuficiente(cita.inicio, ahora)) {
      return { permitida: false, motivo: MotivoDeRechazo.FUERA_DE_PLAZO };
    }

    return { permitida: true };
  }

  /**
   * Lo que recepcion tiene que cumplir para APLICAR una reprogramacion.
   *
   * ES UN SUBCONJUNTO DE `evaluar`, Y LO QUE FALTA ES EL PLAZO DE LAS 24 h. La
   * omision es la decision de esta mitad de la fase, asi que conviene que este
   * razonada:
   *
   *   EL PLAZO GOBIERNA LA PETICION DEL PACIENTE, NO LA EJECUCION DEL
   *   CONSULTORIO. Su funcion es proteger la agenda del odontologo de cambios
   *   con poco margen decididos unilateralmente. Cuando recepcion resuelve, ya
   *   coordino el cambio CON el odontologo —es literalmente lo que dice RN-12—,
   *   asi que la cosa que el plazo protege ya esta satisfecha por otra via.
   *
   *   Y aplicarlo aqui seria contraproducente en el caso que mas importa: una
   *   solicitud presentada con cuatro dias de antelacion que recepcion tarda
   *   tres dias en coordinar quedaria bloqueada justo al resolverla, despues de
   *   que el paciente cumpliera el plazo. El tramite moriria por la demora del
   *   consultorio.
   *
   * LO QUE SI SE REVALIDA, y hace falta porque entre la peticion y la resolucion
   * pasan dias:
   *
   *   EL ESTADO  la cita pudo cancelarse, pasar o atenderse mientras el tramite
   *              esperaba. Aprobar sobre una cita cerrada crearia una cita nueva
   *              sin origen valido.
   *   EL LIMITE  RN-13. Es la revalidacion imprescindible: el contador pudo
   *              llegar a 2 por otra solicitud resuelta en paralelo, y el CHECK
   *              del motor rechazaria la insercion con un 500 en vez de un 403.
   */
  static evaluarAplicacion(cita: {
    readonly estado: EstadoCita;
    readonly vecesReprogramada: number;
  }): VeredictoDeAplicacion {
    if (!ESTADOS_REPROGRAMABLES.includes(cita.estado)) {
      return {
        permitida: false,
        motivo: MotivoDeRechazo.ESTADO_NO_REPROGRAMABLE,
      };
    }

    if (
      cita.vecesReprogramada >= PoliticaDeReprogramacion.MAXIMO_REPROGRAMACIONES
    ) {
      return { permitida: false, motivo: MotivoDeRechazo.LIMITE_ALCANZADO };
    }

    return { permitida: true };
  }

  /**
   * Veces reprogramada que le corresponde a la cita SUCESORA.
   *
   * El contador viaja por la cadena sumando uno, no se reinicia: es lo que hace
   * que el tope de dos de RN-13 sea un tope de la CITA y no de cada solicitud.
   * Sin esto, tres reprogramaciones sucesivas darian tres citas con el contador
   * a 1 y el limite no limitaria nada.
   *
   * `chk_limite_reprogramaciones` vuelve a imponerlo en el motor: si esta
   * funcion devolviera 3, la insercion fallaria. Esa es la red, no la regla.
   */
  static vecesDeLaSucesora(vecesDelOrigen: number): number {
    return vecesDelOrigen + 1;
  }

  /**
   * ¿Faltan al menos 24 h para el inicio?
   *
   * Resta de instantes y nada mas. `>=` por lo razonado en la cabecera: el borde
   * exacto esta permitido porque la regla habla de «menos de 24 h».
   *
   * UNA CITA YA PASADA DA UN RESTANTE NEGATIVO y por tanto `false`, sin necesidad
   * de comprobarlo aparte. No es un accidente afortunado: el mismo `>=` cubre el
   * pasado, y anadir un `if (inicio < ahora)` seria una segunda forma de decidir
   * lo mismo, con la posibilidad de que las dos discrepen en el borde.
   */
  static hayPlazoSuficiente(inicioCita: Date, ahora: Date): boolean {
    return (
      PoliticaDeReprogramacion.horasHasta(inicioCita, ahora) >=
      PoliticaDeReprogramacion.ANTICIPACION_MINIMA_HORAS
    );
  }

  /**
   * Horas (fraccionarias) que faltan para el inicio. Negativo si ya paso.
   *
   * SIN REDONDEAR, a proposito. Redondear a horas enteras haria que 23 h 40 min
   * contaran como 24 y el plazo se incumpliera por veinte minutos; truncar haria
   * que 24 h 00 min 00,001 s contaran como 24 —correcto— pero 23 h 59 min como 23,
   * lo que funciona por casualidad y no por diseno. La comparacion se hace sobre
   * el valor exacto.
   */
  static horasHasta(inicioCita: Date, ahora: Date): number {
    return (
      (inicioCita.getTime() - ahora.getTime()) /
      PoliticaDeReprogramacion.MS_POR_HORA
    );
  }
}

/*
  RN-14 NO SE IMPLEMENTA AQUI, Y LA AUSENCIA ES DELIBERADA.

  «La inasistencia da derecho a una reprogramacion (excepcion al plazo de 24 h),
  que computa dentro del limite de dos.» Es decir: una cita NO_ASISTIO deberia
  poder reprogramarse aunque su hora ya haya pasado.

  No se incluye por dos razones, y conviene que esten escritas para que nadie la
  anada como un `||` mas en `evaluar`:

    1. ESE DERECHO NO ES DE LA CITA, ES DE LA PERSONA. Nace de una inasistencia
       —una cita cerrada— y se ejerce sobre una cita NUEVA que todavia no existe.
       Modelarlo como «NO_ASISTIO es reprogramable» convertiria el tramite en un
       movimiento de la cita perdida, que es justo lo que no es: la franja ya se
       consumio y el odontologo estuvo esperando.

    2. DEPENDE DE UN CONTADOR QUE NO EXISTE. RN-08 cuenta inasistencias en 12
       meses moviles y RN-09 hace que una cancelacion tardia compute como tal.
       Ninguna de las dos esta implementada, asi que hoy no hay forma de saber si
       una inasistencia da derecho o es la segunda del ano.

  Mientras eso falte, se falla CERRADO: una cita NO_ASISTIO no se reprograma por
  esta via. Es el mismo criterio que `AgendarCitaUseCase` aplico al caso del tutor
  de RN-19.
*/
