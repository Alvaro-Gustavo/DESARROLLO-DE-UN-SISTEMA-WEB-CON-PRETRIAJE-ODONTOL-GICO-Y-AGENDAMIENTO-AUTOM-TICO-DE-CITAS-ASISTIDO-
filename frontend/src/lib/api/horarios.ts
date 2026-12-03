import { api } from '@/lib/http/cliente';
import type {
  DefinirJornada,
  DisponibilidadRespuesta,
  ExcepcionHorarioRespuesta,
  JornadaRespuesta,
  RegistrarExcepcion,
} from '@/types/api';

/**
 * Jornada laboral, excepciones de calendario y disponibilidad.
 *
 * TRES RECURSOS, DOS PUBLICOS. La jornada y las excepciones son configuracion
 * interna que solo toca el personal; la disponibilidad es la oferta del
 * consultorio y la consulta tambien el paciente. Viven en el mismo archivo porque
 * una pantalla las usa juntas, pero el backend las separa en prefijos distintos
 * —`/horarios`, `/excepciones-horario` y `/disponibilidad`— precisamente para que
 * no compartan politica de acceso.
 */

/** Jornada del profesional autenticado. Solo ODONTOLOGO. */
export const obtenerMiJornada = (signal?: AbortSignal): Promise<JornadaRespuesta> =>
  api.get<JornadaRespuesta>('/horarios/mi-jornada', signal);

export const obtenerJornadaDe = (
  doctorId: string,
  signal?: AbortSignal,
): Promise<JornadaRespuesta> =>
  api.get<JornadaRespuesta>(`/horarios/${doctorId}`, signal);

/**
 * PUT, no PATCH: reemplaza la semana entera.
 *
 * No existe «anadir banda» en el backend, y no es una carencia: la invariante de
 * no solapamiento es del conjunto, asi que la unica operacion coherente es
 * declarar la semana completa de una vez, de forma atomica.
 */
export const definirJornada = (
  doctorId: string,
  cuerpo: DefinirJornada,
): Promise<JornadaRespuesta> =>
  api.put<JornadaRespuesta>(`/horarios/${doctorId}`, cuerpo);

/**
 * Excepciones dentro de una ventana de fechas.
 *
 * LA VENTANA ES OBLIGATORIA, no un filtro opcional: el backend no acepta un
 * listado sin acotar, y con razon — crecería con los anos y devolveria vacaciones
 * de hace tres ejercicios a quien mira la semana que viene.
 */
export const listarExcepciones = (
  doctorId: string,
  desde: string,
  hasta: string,
  signal?: AbortSignal,
): Promise<readonly ExcepcionHorarioRespuesta[]> =>
  api.get<readonly ExcepcionHorarioRespuesta[]>(
    `/excepciones-horario?doctorId=${encodeURIComponent(doctorId)}` +
      `&desde=${encodeURIComponent(desde)}&hasta=${encodeURIComponent(hasta)}`,
    signal,
  );

export const registrarExcepcion = (
  cuerpo: RegistrarExcepcion,
): Promise<ExcepcionHorarioRespuesta> =>
  api.post<ExcepcionHorarioRespuesta>('/excepciones-horario', cuerpo);

export const eliminarExcepcion = (id: string): Promise<void> =>
  api.delete<void>(`/excepciones-horario/${id}`);

/**
 * Huecos ofertables de un profesional (RF-06).
 *
 * `duracionMinutos` se omite cuando no se sabe el tratamiento: el backend asume
 * un bloque de 30 min, que muestra todos los inicios posibles. No se manda un
 * valor por omision desde aqui para que el servidor siga siendo el que decide
 * cual es.
 */
export const consultarDisponibilidad = (
  doctorId: string,
  desde: string,
  hasta: string,
  duracionMinutos?: number,
  signal?: AbortSignal,
): Promise<DisponibilidadRespuesta> => {
  const parametros = new URLSearchParams({ doctorId, desde, hasta });

  if (duracionMinutos !== undefined) {
    parametros.set('duracionMinutos', String(duracionMinutos));
  }

  return api.get<DisponibilidadRespuesta>(
    `/disponibilidad?${parametros.toString()}`,
    signal,
  );
};
