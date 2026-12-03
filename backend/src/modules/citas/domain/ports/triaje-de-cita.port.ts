/**
 * Lo que el modulo de citas necesita saber de una sesion de triaje.
 *
 * UN PUERTO Y NO `TriajeModule` importado, por la misma doctrina que
 * `PrecioDeTratamientoPort`: se acoplan dos preguntas, no un modulo con sus
 * casos de uso.
 *
 *   1. ¿DE QUIEN ES esta sesion? Para que una cita no pueda vincular el triaje de
 *      otro paciente. Antes del 2026-10-08 nadie lo comprobaba, y no hacia falta
 *      porque ninguna respuesta mostraba el triaje a traves de la cita. Desde que
 *      el odontologo lo ve en su agenda, vincular uno ajeno pondria datos
 *      clinicos de una persona en la consulta de otra.
 *
 *   2. ¿QUE DIJO el clasificador? Solo para el odontologo, y solo de sus citas.
 *
 * El motivo original se descifra únicamente en esta proyección clínica del
 * odontólogo asignado. Las sesiones antiguas pueden no conservarlo.
 */

export const TRIAJE_DE_CITA_PORT = Symbol('TRIAJE_DE_CITA_PORT');

/** La salida del clasificador tal como la ve el odontologo. */
export interface ResumenClinicoDeTriaje {
  readonly referencia: string;
  readonly descripcionOriginal: string | null;
  readonly urgencia: string;
  readonly especialidadSugerida: string;
  readonly razonamientoOrientativo: string;
  readonly clasificadoEn: Date;
}

export interface TriajeDeCitaPort {
  /**
   * `null` si la sesion no existe. `pacienteId: null` si existe pero es anonima
   * —un triaje hecho por telefono sin identificar a nadie—.
   */
  titularDeLaSesion(
    triajeSesionId: string,
  ): Promise<{ readonly pacienteId: string | null } | null>;

  /** Una sola consulta para toda la pagina de la agenda, no una por cita. */
  resumenesClinicos(
    triajeSesionIds: readonly string[],
    doctorId: string,
  ): Promise<ReadonlyMap<string, ResumenClinicoDeTriaje>>;
}
