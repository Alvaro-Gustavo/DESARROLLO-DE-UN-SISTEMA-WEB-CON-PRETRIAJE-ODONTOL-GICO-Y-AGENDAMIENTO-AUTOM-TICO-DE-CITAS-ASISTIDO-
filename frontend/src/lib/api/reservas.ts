import { api } from '@/lib/http/cliente';
import type {
  AgendarCita,
  CitaRespuesta,
  DisponibilidadRespuesta,
  DoctorListadoRespuesta,
  PaginaRespuesta,
  TipoTratamientoRespuesta,
} from '@/types/api';

/**
 * Autoservicio del paciente: elegir profesional, tratamiento, hueco y reservar.
 *
 * ARCHIVO PROPIO Y NO AÑADIDOS A `recepcion.ts`, aunque tres de las cuatro
 * funciones llamen a los mismos endpoints. La razon no es de organizacion, es de
 * contrato: las de recepcion se usan **declarando** para quien se agenda, y estas
 * se usan **sin declararlo**, porque el backend impone el expediente del token. Si
 * compartieran modulo, la siguiente persona que necesitara reservar desde el
 * portal encontraria primero `agendarCita(cuerpo)` —que acepta `pacienteId`— y la
 * usaria, enviando un identificador que en el mejor caso es ruido y en el peor
 * produce un 403.
 *
 * El limite de pagina es el techo del backend (ASVS V13.2.2). Una clinica con
 * tres odontologos y sus catalogos cabe de sobra; si algun dia no cupiera, lo
 * correcto seria paginar en la pantalla, no subir el techo.
 */

const TAMANO_PAGINA_MAXIMO = 100;

/** El backend comprueba que la cita pertenezca a la sesión del paciente. */
export const obtenerMiCita = (
  id: string,
  signal?: AbortSignal,
): Promise<CitaRespuesta> =>
  api.get<CitaRespuesta>(`/citas/${encodeURIComponent(id)}`, signal);

/**
 * Profesionales entre los que el paciente elige.
 *
 * ABIERTO AL ROL PACIENTE EN EL CIERRE DE LA FASE 4. La respuesta NO trae nombre
 * —`DoctorListadoRespuesta` es id, usuarioId, especialidad, colegiatura y fecha
 * de alta—, asi que la pantalla identifica a cada profesional por su
 * ESPECIALIDAD y su numero de colegiatura.
 *
 * Es una limitacion real del modelo y conviene no disimularla: `doctores` no
 * guarda el nombre del profesional, vive en `usuarios` y ese endpoint es de
 * SUPERADMIN. Mostrar la especialidad es ademas lo que de verdad orienta a quien
 * elige —se busca «un ortodoncista», no «el doctor Perez»—, pero la ausencia del
 * nombre es una deuda, no un diseño.
 */
export const listarProfesionales = (
  signal?: AbortSignal,
): Promise<PaginaRespuesta<DoctorListadoRespuesta>> =>
  api.get<PaginaRespuesta<DoctorListadoRespuesta>>(
    `/doctores?tamanoPagina=${TAMANO_PAGINA_MAXIMO}`,
    signal,
  );

/**
 * Tratamientos que ofrece un profesional, con precio y duracion.
 *
 * `activo=true` VIAJA AUNQUE EL BACKEND LO IMPONGA para el rol PACIENTE. No es
 * redundancia inutil: declara la intencion de esta pantalla en el sitio donde se
 * lee, de modo que la peticion es correcta por si misma y no depende de que el
 * servidor la corrija. Si mañana se usara con un token de personal, seguiria
 * pidiendo lo ofertable, que es lo unico que tiene sentido ofrecer.
 *
 * EL PRECIO ES LO QUE HACE UTIL ESTA LLAMADA: con el, la pantalla calcula el 30%
 * de RN-06 y el paciente decide sabiendo cuanto tendra que adelantar.
 */
export const listarTratamientosOfertables = (
  doctorId: string,
  signal?: AbortSignal,
): Promise<PaginaRespuesta<TipoTratamientoRespuesta>> =>
  api.get<PaginaRespuesta<TipoTratamientoRespuesta>>(
    `/tipos-tratamiento?doctorId=${encodeURIComponent(doctorId)}&activo=true&tamanoPagina=${TAMANO_PAGINA_MAXIMO}`,
    signal,
  );

/**
 * Huecos de 30 minutos ofertables (RF-06).
 *
 * `duracionMinutos` SE ENVIA SIEMPRE desde aqui, a diferencia de la pantalla del
 * odontologo, que lo omite para ver todos los inicios posibles. El paciente ya
 * eligio tratamiento cuando llega a este punto, y ofrecerle un inicio donde su
 * tratamiento NO cabe produciria la peor secuencia posible: elige una hora, pulsa
 * reservar, y el backend la rechaza por una razon que la pantalla le habia
 * ocultado.
 */
export const consultarHuecos = (
  doctorId: string,
  desde: string,
  hasta: string,
  duracionMinutos: number,
  signal?: AbortSignal,
): Promise<DisponibilidadRespuesta> =>
  api.get<DisponibilidadRespuesta>(
    `/disponibilidad?doctorId=${encodeURIComponent(doctorId)}&desde=${desde}&hasta=${hasta}&duracionMinutos=${duracionMinutos}`,
    signal,
  );

/**
 * Reserva la franja (RN-05).
 *
 * EL CUERPO NO LLEVA `pacienteId`, Y ES EL PUNTO ENTERO DE ESTA FUNCION. El
 * backend resuelve el expediente desde el token y responde **403** si llega uno
 * ajeno — no lo ignora, lo rechaza. Asi que enviar el propio no seria ni ruido
 * inofensivo: seria una peticion que funciona hoy por casualidad y falla el dia
 * que el identificador que la pantalla cree tener no coincida con el del token.
 *
 * LA CITA NACE `RESERVADA`, no agendada, y con `reservaExpiraEn`. Quien llame a
 * esto tiene que mostrar ese plazo: es lo unico accionable que recibe el paciente,
 * y sin el su reserva se expira sin que sepa que tenia que pagar.
 */
export const reservarCita = (
  cuerpo: Omit<AgendarCita, 'pacienteId'>,
): Promise<CitaRespuesta> => api.post<CitaRespuesta>('/citas', cuerpo);
