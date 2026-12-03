import { PaginaDe } from '../../../shared/domain/pagina';
import type { FichaConfirmacion } from '../domain/ports/ficha-confirmacion.port';
import { Cita } from '../domain/entities/cita.entity';
import type { ResumenClinicoDeTriaje } from '../domain/ports/triaje-de-cita.port';
import {
  EstadoCita,
  transicionesPermitidas,
} from '../domain/value-objects/estado-cita.vo';

/**
 * Forma con la que una cita sale por HTTP.
 *
 * Existe para que la entidad de dominio NO se serialice directamente. Si se
 * devolviera `cita` tal cual, el value object RangoHorario saldria como un
 * objeto anidado `{ inicio, fin }` y cada campo que se anada manana apareceria
 * sin que nadie lo decidiera. Aqui la superficie publica es explicita y plana.
 */
export interface CitaRespuesta {
  readonly recepcion?: unknown;
  readonly confirmacion?: FichaConfirmacion | null;
  readonly id: string;
  readonly pacienteId: string;
  readonly doctorId: string;
  readonly tipoTratamientoId: string;
  readonly fechaHoraInicio: string;
  readonly fechaHoraFin: string;
  readonly duracionMinutos: number;
  readonly estado: EstadoCita;
  /**
   * Estados alcanzables desde el actual.
   *
   * Se incluye para que la interfaz pueda pintar solo los botones legales en
   * vez de replicar la maquina de estados en el cliente — que es como las dos
   * copias acaban divergiendo. No es informacion sensible: la maquina de
   * estados es parte del contrato de la API.
   */
  readonly transicionesPermitidas: readonly EstadoCita[];
  /** ¿Sigue ocupando la franja del doctor? Refleja el EXCLUDE parcial. */
  readonly ocupaAgenda: boolean;
  /**
   * RN-05: hasta cuando esta retenida la franja, en ISO 8601. `null` si no es una
   * reserva.
   *
   * SALE EN LA RESPUESTA porque es lo unico accionable que el paciente recibe al
   * reservar: sin este dato no sabria cuanto tiempo tiene para pagar, y su reserva
   * se expiraria sin aviso. Es el equivalente al reloj de una compra en linea.
   */
  readonly reservaExpiraEn: string | null;
  readonly creadoPor: string;
  readonly creadoEn: string;
}

/**
 * La orientacion del triaje que origino la cita, tal como la ve el odontologo.
 *
 * El motivo se lee desde su columna cifrada solo para el odontólogo asignado.
 */
export interface TriajeDeLaCitaRespuesta {
  readonly referencia: string;
  readonly descripcionOriginal: string | null;
  readonly urgencia: string;
  readonly especialidadSugerida: string;
  readonly razonamientoOrientativo: string;
  readonly clasificadoEn: string;
}

/**
 * La cita con su triaje. SOLO la construye la respuesta al odontologo titular.
 *
 * DOS TIPOS Y NO UN CAMPO OPCIONAL SIEMPRE PRESENTE: para el resto de roles la
 * clave `triaje` no existe en el JSON —ni siquiera como `null`—, de modo que la
 * respuesta no delata que esa cita tiene un triaje vinculado.
 */
export interface CitaConTriajeRespuesta extends CitaRespuesta {
  readonly triaje: TriajeDeLaCitaRespuesta;
}

export interface PaginaRespuesta<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly pagina: number;
  readonly tamanoPagina: number;
  /** Calculado aqui para que el cliente no tenga que replicar la division. */
  readonly totalPaginas: number;
}

export const aCitaRespuesta = (
  cita: Cita,
  triaje?: ResumenClinicoDeTriaje,
  confirmacion?: FichaConfirmacion | null,
): CitaRespuesta | CitaConTriajeRespuesta => ({
  id: cita.id,
  pacienteId: cita.pacienteId,
  doctorId: cita.doctorId,
  tipoTratamientoId: cita.tipoTratamientoId,
  fechaHoraInicio: cita.rango.inicio.toISOString(),
  fechaHoraFin: cita.rango.fin.toISOString(),
  duracionMinutos: cita.rango.duracionMinutos(),
  estado: cita.estado,
  transicionesPermitidas: transicionesPermitidas(cita.estado),
  ocupaAgenda: cita.ocupaAgenda(),
  reservaExpiraEn: cita.reservaExpiraEn?.toISOString() ?? null,
  creadoPor: cita.creadoPor,
  creadoEn: cita.creadoEn.toISOString(),
  ...(confirmacion === undefined ? {} : { confirmacion }),
  ...(triaje === undefined
    ? {}
    : {
        triaje: {
          referencia: triaje.referencia,
          descripcionOriginal: triaje.descripcionOriginal,
          urgencia: triaje.urgencia,
          especialidadSugerida: triaje.especialidadSugerida,
          razonamientoOrientativo: triaje.razonamientoOrientativo,
          clasificadoEn: triaje.clasificadoEn.toISOString(),
        },
      }),
});

export const aPaginaRespuesta = (
  pagina: PaginaDe<Cita>,
  triajes: ReadonlyMap<string, ResumenClinicoDeTriaje> = new Map(),
  confirmaciones?: ReadonlyMap<string, FichaConfirmacion>,
): PaginaRespuesta<CitaRespuesta> => ({
  items: pagina.items.map((cita) =>
    aCitaRespuesta(
      cita,
      triajes.get(cita.id),
      confirmaciones === undefined
        ? undefined
        : (confirmaciones.get(cita.id) ?? null),
    ),
  ),
  total: pagina.total,
  pagina: pagina.pagina,
  tamanoPagina: pagina.tamanoPagina,
  totalPaginas: Math.ceil(pagina.total / pagina.tamanoPagina),
});
