import {
  DatosNuevaExcepcion,
  ExcepcionHorario,
} from '../entities/excepcion-horario.entity';
import { JornadaSemanal } from '../entities/jornada-semanal.entity';

export const HORARIO_REPOSITORY = Symbol('HORARIO_REPOSITORY');

/** Ventana de fechas para consultar excepciones. Ambos extremos inclusivos. */
export interface RangoDeFechas {
  readonly desde: Date;
  readonly hasta: Date;
}

/**
 * Puerto de persistencia de horarios laborales y sus excepciones.
 *
 * El dominio declara QUE necesita; `PrismaHorarioRepository` decide COMO. Nada
 * de este archivo conoce Prisma, SQL ni HTTP.
 */
export interface HorarioRepositoryPort {
  /**
   * Jornada semanal vigente de un profesional.
   *
   * Devuelve una jornada VACIA —no null— cuando el doctor no tiene bandas
   * definidas. Para la agenda, "sin configurar" y "no atiende" significan lo
   * mismo: no hay huecos que ofertar, y obligar al consumidor a distinguirlos
   * solo multiplicaria los caminos sin cambiar la respuesta. Que el doctor
   * EXISTA es una pregunta distinta, y la responde `existeDoctor`.
   */
  obtenerJornada(doctorId: string): Promise<JornadaSemanal>;

  /**
   * Reemplaza la jornada completa de un profesional, de forma ATOMICA.
   *
   * Borra las bandas anteriores e inserta las nuevas en una sola transaccion.
   * No hay operaciones de "anadir banda" ni "quitar banda", y es deliberado: la
   * invariante de no solapamiento es del conjunto, no de la fila. Ver la nota de
   * `JornadaSemanal`.
   *
   * Es idempotente: enviar dos veces la misma jornada deja el mismo estado.
   *
   * @throws DoctorDeJornadaNoEncontradoError si el doctor no existe (el
   *   adaptador traduce la violacion de clave foranea).
   * @throws BandasSolapadasError si el motor rechaza un cruce que el dominio no
   *   detecto — no deberia ocurrir, y si ocurre es un error de programacion que
   *   el adaptador traduce en vez de dejar escapar un 23P01.
   */
  reemplazarJornada(
    doctorId: string,
    jornada: JornadaSemanal,
  ): Promise<JornadaSemanal>;

  /** ¿Existe el perfil de doctor indicado? */
  existeDoctor(doctorId: string): Promise<boolean>;

  /**
   * Registra una excepcion de calendario.
   *
   * @throws DoctorDeJornadaNoEncontradoError si el doctor no existe.
   */
  crearExcepcion(datos: DatosNuevaExcepcion): Promise<ExcepcionHorario>;

  /**
   * Excepciones de un profesional dentro de una ventana de fechas.
   *
   * Ordenadas por fecha ascendente: es el orden en que las consume el generador
   * de rejilla y el que espera quien revisa un calendario.
   */
  listarExcepciones(
    doctorId: string,
    rango: RangoDeFechas,
  ): Promise<readonly ExcepcionHorario[]>;

  buscarExcepcionPorId(id: string): Promise<ExcepcionHorario | null>;

  /**
   * Retira una excepcion.
   *
   * Borrado FISICO, a diferencia del catalogo de tratamientos, que usa baja
   * logica. El motivo es que nada apunta a una excepcion con `ON DELETE
   * RESTRICT`: es configuracion vigente, no un hecho registrado del que cuelgue
   * una cita o un asiento. Retirar un cierre que se puso por error debe
   * devolver la agenda a su estado anterior, no dejar una fila inactiva que
   * complique la consulta de disponibilidad.
   */
  eliminarExcepcion(id: string): Promise<void>;
}
