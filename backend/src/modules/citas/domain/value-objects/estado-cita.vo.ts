/**
 * Estados por los que pasa una cita.
 *
 * Enum propio del dominio, NO el de @prisma/client. Mismo criterio que
 * RolUsuario: la capa de negocio no depende de un tipo generado por el ORM. El
 * mapeo entre ambos vive en el repositorio, que es la frontera, y un test de
 * arquitectura vigila que no diverjan.
 *
 * Los nueve valores y su orden replican el enum `estado_cita` de la migracion.
 * RESERVADA y EXPIRADA se incorporaron en 20261005120000_vocabularios_reserva
 * y van en los extremos porque alli se insertaron (BEFORE 'AGENDADA' / AFTER
 * 'NO_ASISTIO'): el orden de un enum de PostgreSQL es su orden de comparacion.
 */
export enum EstadoCita {
  /**
   * RN-05. El paciente tomo el hueco por su cuenta y el adelanto del 30% esta
   * pendiente de verificacion por recepcion.
   *
   * OCUPA la franja, y es lo que hace que la retencion retenga algo: si no la
   * ocupara, dos pacientes podrian reservar el mismo horario mientras ambos
   * pagan, y uno de los dos adelantos quedaria cobrado sin cita posible.
   */
  RESERVADA = 'RESERVADA',
  AGENDADA = 'AGENDADA',
  CONFIRMADA = 'CONFIRMADA',
  CHECKIN = 'CHECKIN',
  EN_ATENCION = 'EN_ATENCION',
  COMPLETADA = 'COMPLETADA',
  CANCELADA = 'CANCELADA',
  NO_ASISTIO = 'NO_ASISTIO',
  /**
   * RN-05. La retencion vencio sin confirmacion de pago y la franja se libero.
   *
   * Terminal, y deliberadamente distinto de CANCELADA: aquella es una decision
   * de alguien, este un abandono. Mezclarlos impediria medir cuantas reservas
   * se pierden por falta de pago, que es justamente lo que el adelanto
   * pretende corregir y la metrica que el proyecto se propone mover.
   */
  EXPIRADA = 'EXPIRADA',
}

/**
 * Transiciones permitidas. Es la maquina de estados de la cita, y vive en el
 * dominio porque es una regla de negocio, no una restriccion tecnica: la base
 * acepta cualquier valor del enum en cualquier momento.
 *
 * El recorrido normal es AGENDADA -> CONFIRMADA -> CHECKIN -> EN_ATENCION ->
 * COMPLETADA. Las salidas laterales son CANCELADA y NO_ASISTIO.
 *
 * Por que importa prohibir los saltos: pasar de AGENDADA directamente a
 * COMPLETADA registraria como atendido a un paciente que nunca llego a la
 * clinica, y de esa fila cuelgan la ficha clinica y la transaccion financiera.
 * Un salto asi no es un descuido de interfaz: es un cobro sin atencion.
 */
const TRANSICIONES: Readonly<Record<EstadoCita, readonly EstadoCita[]>> = {
  // RN-05. Una reserva tiene tres salidas y ninguna mas:
  //
  //   AGENDADA   recepcion verifico el adelanto del 30%. Pasa a AGENDADA y no
  //              a CONFIRMADA a proposito: son dos confirmaciones distintas.
  //              Esta dice que el pago existe; CONFIRMADA sigue significando
  //              que el paciente avisa que vendra, normalmente al responder al
  //              recordatorio de 48 h de RN-15.
  //   EXPIRADA   vencio el plazo sin pago.
  //   CANCELADA  el paciente o recepcion la retira antes de pagar.
  //
  // No cabe CHECKIN: nadie entra a la consulta con el adelanto sin verificar,
  // porque entonces la barrera economica frente al acaparamiento de agenda
  // —que es la funcion entera del 30%— se saltaria apareciendo en la puerta.
  [EstadoCita.RESERVADA]: [
    EstadoCita.AGENDADA,
    EstadoCita.EXPIRADA,
    EstadoCita.CANCELADA,
  ],
  [EstadoCita.AGENDADA]: [
    EstadoCita.CONFIRMADA,
    EstadoCita.CHECKIN,
    EstadoCita.CANCELADA,
    EstadoCita.NO_ASISTIO,
  ],
  [EstadoCita.CONFIRMADA]: [
    EstadoCita.CHECKIN,
    EstadoCita.CANCELADA,
    EstadoCita.NO_ASISTIO,
  ],
  // Desde CHECKIN ya no cabe NO_ASISTIO: el paciente esta fisicamente en la
  // clinica, asi que marcarlo como ausente seria falsear el registro.
  [EstadoCita.CHECKIN]: [EstadoCita.EN_ATENCION, EstadoCita.CANCELADA],
  // Una atencion empezada no se cancela: o se completa, o quedaria un
  // tratamiento a medias sin constancia de que ocurrio.
  [EstadoCita.EN_ATENCION]: [EstadoCita.COMPLETADA],
  // Los cuatro terminales. De ellos no sale ninguna transicion: corregir una
  // cita ya cerrada exige una operacion administrativa con su propia
  // auditoria, no reabrirla por el mismo endpoint que la avanzo.
  //
  // EXPIRADA tampoco se reabre, y es intencionado: su franja ya volvio al
  // mercado y puede estar ocupada por otro paciente. Lo que corresponde tras
  // una expiracion es reservar de nuevo, no resucitar la reserva perdida.
  [EstadoCita.COMPLETADA]: [],
  [EstadoCita.CANCELADA]: [],
  [EstadoCita.NO_ASISTIO]: [],
  [EstadoCita.EXPIRADA]: [],
};

export const esTransicionValida = (
  desde: EstadoCita,
  hacia: EstadoCita,
): boolean => TRANSICIONES[desde].includes(hacia);

export const transicionesPermitidas = (
  desde: EstadoCita,
): readonly EstadoCita[] => TRANSICIONES[desde];

/**
 * Estados que NO liberan la franja del doctor.
 *
 * DEBE reflejar exactamente el predicado del EXCLUDE
 * `excl_citas_doctor_sin_solapamiento`, que desde la migracion
 * 20261005120100_agenda_reservas es:
 *
 *     WHERE (estado <> 'CANCELADA' AND estado <> 'EXPIRADA')
 *
 * Que ambos coincidan no es cosmetico. Si esta funcion exceptuara un estado que
 * la base sigue bloqueando, la aplicacion ofertaria un hueco que el motor
 * despues rechazaria, y el paciente veria fallar una reserva sobre un horario
 * que el sistema acababa de presentarle como libre. Si exceptuara uno MENOS
 * —el caso de EXPIRADA si se hubiera olvidado—, la franja de cada reserva
 * vencida quedaria retirada de la oferta para siempre y la agenda se
 * estrecharia sola, sin aviso y sin error visible.
 *
 * COMPLETADA y NO_ASISTIO siguen ocupando, por el motivo original: el doctor
 * reservo y consumio ese horario igualmente.
 */
export const ocupaAgenda = (estado: EstadoCita): boolean =>
  estado !== EstadoCita.CANCELADA && estado !== EstadoCita.EXPIRADA;
