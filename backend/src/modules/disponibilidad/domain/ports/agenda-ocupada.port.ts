export const AGENDA_OCUPADA = Symbol('AGENDA_OCUPADA');

/**
 * Un tramo de la agenda que ya esta tomado, en instantes reales.
 *
 * No es una cita: es la SOMBRA de una cita. No lleva paciente, ni tratamiento,
 * ni estado, y es deliberado (ASVS V8.3.2, minimizacion): la rejilla solo
 * necesita saber que ese rango no se puede ofertar. Si llevara el paciente, un
 * endpoint que el PACIENTE puede llamar tendria en la mano quien mas va al
 * dentista y a que hora, y eso es exactamente la fuga que el Habeas Data de la
 * nota de contexto prohibe.
 */
export interface TramoOcupado {
  readonly inicio: Date;
  readonly fin: Date;
}

/**
 * Puerto de lectura de la agenda tomada de un profesional.
 *
 * POR QUE NO SE REUTILIZA `CitaRepositoryPort`. Mismo criterio que documenta
 * `PerfilDoctorPort`: compartir un puerto es compartir la PREGUNTA. Aqui la
 * pregunta no es «dame las citas» —con su paginacion, su estado, su paciente y
 * su tratamiento— sino «que minutos estan tomados». Son dos preguntas distintas,
 * y la segunda devuelve estrictamente menos datos.
 *
 * El beneficio no es estetico: al no poder devolver una cita, este puerto no
 * puede filtrar datos clinicos por descuido.
 */
export interface AgendaOcupadaPort {
  /**
   * Tramos tomados de un doctor que INTERSECAN la ventana `[desde, hasta)`.
   *
   * Tiene que incluir la cita que EMPIEZA antes de `desde` y termina dentro: si
   * se filtrara por `inicio >= desde`, una cita de 08:30 a 09:30 no aparecería al
   * consultar desde las 09:00 y la rejilla ofertaria un hueco ya ocupado. Es el
   * mismo cuidado que `PrismaCitaRepository.listar` documenta para su ventana.
   *
   * Solo cuenta lo que OCUPA agenda: una cita CANCELADA o EXPIRADA no se
   * devuelve, igual que el predicado del EXCLUDE de `citas` las excluye. Esa
   * paridad es lo que hace que una reserva vencida libere su franja (RN-05).
   */
  tramosOcupados(
    doctorId: string,
    desde: Date,
    hasta: Date,
  ): Promise<readonly TramoOcupado[]>;
}
