import { ExcepcionHorario } from '../domain/entities/excepcion-horario.entity';
import { JornadaSemanal } from '../domain/entities/jornada-semanal.entity';
import {
  DIAS_DE_LA_SEMANA,
  DiaSemana,
} from '../domain/value-objects/dia-semana.vo';

/**
 * Contratos de salida del modulo de Horarios.
 *
 * Interfaces explicitas en vez de devolver la entidad: la superficie publica se
 * declara, no se hereda. Devolver `JornadaSemanal` expondria sus metodos y haria
 * que cualquier campo nuevo del dominio saliera por la API sin que nadie lo
 * decidiera.
 *
 * LAS HORAS SALEN EN `HH:MM`, no en minutos desde medianoche. La base guarda
 * minutos porque es la representacion que no se puede malinterpretar; la API
 * habla el formato que una persona lee. La conversion vive en `MinutoDelDia`,
 * que es el unico punto donde ocurre.
 */

export interface BandaRespuesta {
  readonly horaInicio: string;
  readonly horaFin: string;
}

export interface DiaDeJornadaRespuesta {
  readonly dia: DiaSemana;
  readonly bandas: readonly BandaRespuesta[];
}

export interface JornadaRespuesta {
  readonly doctorId: string;
  /**
   * Los SIETE dias, siempre, incluidos los que no se atienden (con `bandas`
   * vacío).
   *
   * Devolver solo los dias laborables obligaria al cliente a reconstruir la
   * semana completa para pintar un calendario, y a decidir por su cuenta en que
   * orden van los dias. Con los siete presentes, la respuesta se renderiza
   * directamente y el orden —lunes primero, ISO-8601— lo fija el servidor.
   */
  readonly dias: readonly DiaDeJornadaRespuesta[];
  /** Minutos de atencion declarados en la semana. Util para el panel de carga. */
  readonly minutosSemanales: number;
}

export interface ExcepcionRespuesta {
  readonly id: string;
  readonly doctorId: string;
  /** `YYYY-MM-DD`, sin hora ni zona: es una fecha de calendario. */
  readonly fecha: string;
  readonly disponible: boolean;
  /** Nulos cuando la excepcion abarca el dia completo. */
  readonly horaInicio: string | null;
  readonly horaFin: string | null;
  readonly motivo: string | null;
  /**
   * Derivado, no almacenado: es `tramo === undefined`.
   *
   * Se expone para que el cliente no tenga que inferir del par de nulos lo que
   * el servidor ya sabe, que es justo donde se cuelan las interpretaciones
   * divergentes entre frontend y backend.
   */
  readonly diaCompleto: boolean;
  readonly creadoEn: string;
}

export const aJornadaRespuesta = (
  doctorId: string,
  jornada: JornadaSemanal,
): JornadaRespuesta => ({
  doctorId,
  dias: DIAS_DE_LA_SEMANA.map((dia) => ({
    dia,
    bandas: jornada.bandasDe(dia).map((banda) => ({
      horaInicio: banda.inicio.toHHMM(),
      horaFin: banda.fin.toHHMM(),
    })),
  })),
  minutosSemanales: jornada.minutosSemanales(),
});

export const aExcepcionRespuesta = (
  excepcion: ExcepcionHorario,
): ExcepcionRespuesta => ({
  id: excepcion.id,
  doctorId: excepcion.doctorId,
  // `toISOString().slice(0, 10)` y no una conversion local: la columna es DATE y
  // se guardo a medianoche UTC justamente para que el dia no se desplace. Pasar
  // por la zona del servidor aqui volveria a introducir ese desplazamiento.
  fecha: excepcion.fecha.toISOString().slice(0, 10),
  disponible: excepcion.disponible,
  horaInicio: excepcion.tramo?.inicio.toHHMM() ?? null,
  horaFin: excepcion.tramo?.fin.toHHMM() ?? null,
  motivo: excepcion.motivo ?? null,
  diaCompleto: excepcion.esDeDiaCompleto(),
  creadoEn: excepcion.creadoEn.toISOString(),
});
