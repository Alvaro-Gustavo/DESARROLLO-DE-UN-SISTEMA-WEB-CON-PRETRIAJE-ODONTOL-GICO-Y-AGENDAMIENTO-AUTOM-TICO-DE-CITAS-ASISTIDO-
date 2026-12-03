import { api } from '@/lib/http/cliente';
import type {
  FichaClinicaRespuesta,
  FichaDelHistorialRespuesta,
  OdontogramaPiezaRespuesta,
  OdontogramaRespuesta,
  PaginaRespuesta,
  PerfilRespuesta,
  RegistrarEstadoPieza,
  RegistrarFichaClinica,
} from '@/types/api';

/**
 * Llamadas al historial clinico y al odontograma.
 *
 * Es el modulo con el dato mas sensible del sistema —categoria especial, salud—
 * y con la particularidad de que **nada de lo que escribe se puede deshacer**:
 * los triggers de `fichas_clinicas` y `odontograma_piezas` rechazan `UPDATE`,
 * `DELETE` y `TRUNCATE` con SQLSTATE 23001, verificado por SQL directo.
 *
 * Por eso aqui no hay ninguna funcion de edicion ni de borrado. No es una
 * omision pendiente de completar: el puerto del backend tampoco las declara.
 */

export const TAMANO_PAGINA_HISTORIAL = 20;

/**
 * Historial de actos clinicos de un paciente.
 *
 * EL FILTRO POR DOCTOR NO ES UN PARAMETRO, y conviene saberlo antes de buscarlo:
 * `ListarHistorialQueryDto` solo acepta `pacienteId`, `pagina` y `tamanoPagina`.
 * El alcance lo decide el backend a partir del token —un odontologo recibe **solo
 * las fichas que el firmo**; un SUPERADMIN, todas, en modo auditoria—.
 *
 * Es deliberado: si `doctorId` viajara en la query, bastaria con omitirlo para
 * ver el historial de un colega. La consecuencia visible es que un odontologo
 * puede ver "sin actos" en un paciente que si tiene historial con otro
 * profesional, y la pantalla lo dice en vez de dejarlo suponer.
 */
export const listarHistorial = (
  pacienteId: string,
  pagina: number,
  signal?: AbortSignal,
  tamanoPagina: number = TAMANO_PAGINA_HISTORIAL,
): Promise<PaginaRespuesta<FichaDelHistorialRespuesta>> =>
  api.get<PaginaRespuesta<FichaDelHistorialRespuesta>>(
    `/fichas-clinicas?pacienteId=${encodeURIComponent(pacienteId)}&pagina=${pagina}&tamanoPagina=${tamanoPagina}`,
    signal,
  );

/**
 * Tamano de pagina de la linea de tiempo: el maximo que admite el backend.
 *
 * La linea de tiempo se imprime, y un reporte que se cortara en la consulta 20
 * sin decirlo seria un documento clinico incompleto. Con 100 por pagina un
 * historial normal cabe en una sola peticion; si no cabe, la pantalla ofrece
 * cargar las anteriores y avisa en el propio reporte.
 */
export const TAMANO_PAGINA_LINEA_DE_TIEMPO = 100;

/**
 * Firma un acto clinico.
 *
 * DEFINITIVO AL ENVIAR. No hay edicion posterior ni borrado, ni por API ni por
 * SQL: la inmutabilidad la impone el motor, no el codigo. Un error de
 * transcripcion se corrige registrando un acto nuevo que lo aclare, nunca
 * modificando el anterior — que es exactamente como funciona un historial
 * clinico en papel.
 */
export const registrarFicha = (
  cuerpo: RegistrarFichaClinica,
): Promise<FichaClinicaRespuesta> =>
  api.post<FichaClinicaRespuesta>('/fichas-clinicas', cuerpo);

/**
 * Odontograma consolidado del paciente.
 *
 * Cruza doctores: incluye las anotaciones de todos los profesionales, porque un
 * mapa de la dentadura con huecos por autor produciria piezas "sin tocar" que en
 * realidad estan extraidas.
 *
 * Solo devuelve las piezas CON alguna anotacion. Las 32 posiciones las pinta el
 * cliente desde `lib/fdi.ts`.
 */
export const consultarOdontograma = (
  pacienteId: string,
  signal?: AbortSignal,
): Promise<OdontogramaRespuesta> =>
  api.get<OdontogramaRespuesta>(`/odontogramas/${pacienteId}`, signal);

/**
 * Anota el estado de una pieza DENTRO de una ficha.
 *
 * La anotacion cuelga de un acto clinico concreto y no existe suelta: por eso la
 * ruta lleva el id de la ficha. Quien anota debe ser el mismo odontologo que
 * firmo esa ficha.
 *
 * Cada llamada agrega un EVENTO. Anotar dos veces la misma pieza no reescribe la
 * primera anotacion: deja las dos, y el odontograma consolidado toma la mas
 * reciente como vigente.
 */
export const anotarPieza = (
  fichaClinicaId: string,
  cuerpo: RegistrarEstadoPieza,
): Promise<OdontogramaPiezaRespuesta> =>
  api.post<OdontogramaPiezaRespuesta>(
    `/fichas-clinicas/${fichaClinicaId}/piezas`,
    cuerpo,
  );

/** Identidad del usuario autenticado: `{ id, rol }`, nada mas. */
export const obtenerPerfilActual = (
  signal?: AbortSignal,
): Promise<PerfilRespuesta> => api.get<PerfilRespuesta>('/perfil', signal);
