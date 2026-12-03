/**
 * Estado comercial de un presupuesto.
 *
 * Declarado en el dominio y NO importado de @prisma/client, por la misma razon
 * que EstadoCita y EstadoPieza: el dominio no depende de un tipo generado por el
 * ORM. El test estado-presupuesto.spec.ts vigila que no diverjan.
 *
 * VENCIDO ES DISTINTO DE LOS DEMAS, y entenderlo es entender el modulo entero.
 * Los otros cuatro los escribe alguien: un doctor envia, un paciente acepta o
 * rechaza. VENCIDO no lo decide nadie, lo decide el paso del tiempo — y por eso
 * NUNCA se almacena en la columna `estado`.
 *
 * Guardarlo obligaria a que algun proceso recorriera la tabla marcando los
 * caducados, y el dia que ese proceso fallara la fila diria ENVIADO sobre un
 * presupuesto vencido hace meses. Un dato derivado que se calcula al leer no
 * puede quedarse obsoleto. La columna guarda ENVIADO; `estadoVigente()` devuelve
 * VENCIDO cuando corresponde.
 */
export enum EstadoPresupuesto {
  BORRADOR = 'BORRADOR',
  ENVIADO = 'ENVIADO',
  ACEPTADO = 'ACEPTADO',
  RECHAZADO = 'RECHAZADO',
  VENCIDO = 'VENCIDO',
}

/**
 * Transiciones permitidas, por estado ALMACENADO.
 *
 * VENCIDO no aparece como origen ni como destino: no es un estado al que se
 * transite, es una lectura del reloj. Que un presupuesto vencido no pueda
 * aceptarse lo impone Presupuesto.cambiarEstado consultando la fecha, no esta
 * tabla.
 */
const TRANSICIONES: Readonly<Record<EstadoPresupuesto, readonly EstadoPresupuesto[]>> =
  {
    // Un borrador solo puede salir hacia el paciente. No se acepta lo que
    // todavia no se ha ofrecido.
    [EstadoPresupuesto.BORRADOR]: [EstadoPresupuesto.ENVIADO],
    [EstadoPresupuesto.ENVIADO]: [
      EstadoPresupuesto.ACEPTADO,
      EstadoPresupuesto.RECHAZADO,
    ],
    // Terminales. Un presupuesto rechazado no se "reabre": se emite uno nuevo,
    // que es lo que deja constancia de que hubo dos ofertas distintas.
    [EstadoPresupuesto.ACEPTADO]: [],
    [EstadoPresupuesto.RECHAZADO]: [],
    [EstadoPresupuesto.VENCIDO]: [],
  };

export const esTransicionValida = (
  desde: EstadoPresupuesto,
  hacia: EstadoPresupuesto,
): boolean => TRANSICIONES[desde].includes(hacia);

export const transicionesPermitidas = (
  desde: EstadoPresupuesto,
): readonly EstadoPresupuesto[] => TRANSICIONES[desde];

/**
 * ¿El presupuesto sigue esperando una respuesta del paciente?
 *
 * Es el unico estado en el que el vencimiento tiene sentido: un borrador no se
 * ha ofrecido y un presupuesto ya resuelto no caduca hacia atras.
 */
export const admiteVencimiento = (estado: EstadoPresupuesto): boolean =>
  estado === EstadoPresupuesto.ENVIADO;

/**
 * ¿El presupuesto quedo cerrado, gane o pierda?
 *
 * Util para el listado y para decidir si procede emitir uno nuevo.
 */
export const esTerminal = (estado: EstadoPresupuesto): boolean =>
  TRANSICIONES[estado].length === 0;

/** Estados que un editor puede seguir tocando. Solo el borrador. */
export const admiteEdicion = (estado: EstadoPresupuesto): boolean =>
  estado === EstadoPresupuesto.BORRADOR;
