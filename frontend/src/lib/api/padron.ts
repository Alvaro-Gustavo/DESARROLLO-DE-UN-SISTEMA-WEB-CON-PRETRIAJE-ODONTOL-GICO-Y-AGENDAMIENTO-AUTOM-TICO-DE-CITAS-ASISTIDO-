import { api } from '@/lib/http/cliente';
import type {
  ActualizarPaciente,
  CitaRespuesta,
  CrearPaciente,
  CrearRecepcionista,
  PacienteRespuesta,
  PaginaRespuesta,
  PresupuestoRespuesta,
  RecepcionistaRespuesta,
} from '@/types/api';

/**
 * Llamadas del padron de pacientes y del directorio de recepcion.
 *
 * Van juntas porque son el mismo tipo de recurso —registros de personas que
 * administra el personal— y porque ambas comparten la misma restriccion de
 * fondo: el alta cuelga de una cuenta de `usuarios` que debe existir antes, y
 * que solo administracion crea (`POST /usuarios`, desde el 2026-10-03).
 * Separarlas en dos archivos repartiria esa nota en dos sitios.
 *
 * NO DUPLICAN lo que ya hay en `recepcion.ts`. Alli vive `buscarPacientes`, que
 * es el selector del agendamiento: devuelve 10 resultados para elegir uno. Aqui
 * el padron se recorre pagina a pagina, que es otra operacion aunque golpee el
 * mismo endpoint.
 */

/** Techo de pagina del backend (`TAMANO_PAGINA_MAXIMO`). */
export const TAMANO_PAGINA_MAXIMO = 100;

/** Filas por pagina del padron. Muy por debajo del techo: es una tabla que se lee. */
export const TAMANO_PAGINA_PADRON = 20;

function consulta(
  parametros: Record<string, string | number | undefined>,
): string {
  const partes = Object.entries(parametros)
    .filter(([, valor]) => valor !== undefined && valor !== '')
    .map(
      ([clave, valor]) =>
        `${encodeURIComponent(clave)}=${encodeURIComponent(String(valor))}`,
    );

  return partes.length === 0 ? '' : `?${partes.join('&')}`;
}

// ---------------------------------------------------------------------------
// Pacientes
// ---------------------------------------------------------------------------

export interface FiltroDelPadron {
  /** Busqueda parcial por nombre, resuelta EN EL SERVIDOR (`?texto=`). */
  readonly texto?: string;
  readonly pagina?: number;
}

/**
 * Padron paginado.
 *
 * La busqueda la hace el servidor y no el navegador, al reves que el catalogo de
 * tratamientos. La diferencia es el tamaño: un catalogo son decenas de lineas y
 * cabe entero en memoria; el padron de una clinica no, y traerlo para filtrar un
 * apellido seria descargar la base de datos.
 *
 * `GET /pacientes` admite SUPERADMIN, RECEPCIONISTA y ODONTOLOGO. Un PACIENTE
 * recibe 403: no recorre el padron de los demas.
 */
export const listarPacientes = (
  filtro: FiltroDelPadron,
  signal?: AbortSignal,
): Promise<PaginaRespuesta<PacienteRespuesta>> =>
  api.get<PaginaRespuesta<PacienteRespuesta>>(
    `/pacientes${consulta({
      texto: filtro.texto,
      pagina: filtro.pagina ?? 1,
      tamanoPagina: TAMANO_PAGINA_PADRON,
    })}`,
    signal,
  );

/**
 * Alta de ficha. Solo SUPERADMIN y RECEPCIONISTA.
 *
 * EXIGE EL `usuarioId` DE UNA CUENTA YA CREADA. Ver la nota de `CrearPaciente`:
 * la cuenta la crea administracion antes que la ficha.
 *
 * Un odontologo recibe 403 aunque si pueda listar el padron: consultar a quien
 * atiende no es lo mismo que darlo de alta.
 */
export const crearPaciente = (
  cuerpo: CrearPaciente,
): Promise<PacienteRespuesta> =>
  api.post<PacienteRespuesta>('/pacientes', cuerpo);

/**
 * Rectificacion de datos personales (Habeas Data, Art. 130 CPE Bolivia).
 *
 * SIN @Roles en el backend a proposito: la pide el personal o el propio titular,
 * y esa segunda regla necesita cargar el recurso, asi que la decide el caso de
 * uso y no un guard.
 *
 * EL CUERPO SE CONSTRUYE OMITIENDO LO QUE NO CAMBIA. Un campo ausente significa
 * "no tocar"; enviar `telefonoContacto: null` significa "borrarlo". Quien llame
 * a esto debe respetar la diferencia — mandar el objeto entero en cada edicion
 * convertiria un campo vacio en un borrado no querido.
 */
export const actualizarPaciente = (
  id: string,
  cuerpo: ActualizarPaciente,
): Promise<PacienteRespuesta> =>
  api.patch<PacienteRespuesta>(`/pacientes/${id}`, cuerpo);

/**
 * Ficha del PROPIO titular (`GET /pacientes/mi-ficha`).
 *
 * ES EL UNICO ENDPOINT CLINICO-ADMINISTRATIVO QUE UN PACIENTE PUEDE LLAMAR, y
 * existe por una razon legal explicita: el controlador lo documenta como Habeas
 * Data, Art. 130 de la Constitucion boliviana — el titular tiene derecho a
 * conocer los datos que se guardan sobre el.
 *
 * NO LLEVA IDENTIFICADOR, y esa ausencia es el diseno: el backend resuelve la
 * ficha por el `usuarioId` del token. Un paciente no conoce su propio
 * `pacienteId` —nunca se le muestra— y, sobre todo, si la ruta aceptara un id
 * cualquiera podria tantear los de otros.
 *
 * Responde 404 a quien no tiene ficha: personal de la clinica, o un paciente
 * cuya alta todavia no hizo recepcion.
 */
export const obtenerMiFicha = (
  signal?: AbortSignal,
): Promise<PacienteRespuesta> =>
  api.get<PacienteRespuesta>('/pacientes/mi-ficha', signal);

/** Cuerpo de `POST /pacientes/mi-ficha`. */
export interface CompletarMiFicha {
  readonly nombreCompleto: string;
  /** AAAA-MM-DD. */
  readonly fechaNacimiento: string;
  readonly telefonoContacto?: string | null;
}

/**
 * El paciente completa SU ficha (2026-10-11): es lo que pide el portal a quien
 * entro con Google por primera vez, porque Google no da la fecha de nacimiento.
 * Una sola vez; despues, los cambios los hace recepcion.
 */
export const completarMiFicha = (
  cuerpo: CompletarMiFicha,
): Promise<PacienteRespuesta> =>
  api.post<PacienteRespuesta>('/pacientes/mi-ficha', cuerpo);

/**
 * Citas del PROPIO titular.
 *
 * NO LLEVA `pacienteId`, y es lo importante de esta funcion. Desde el
 * 2026-09-25 el backend acepta a un PACIENTE en `GET /citas` e **impone** el
 * filtro con la ficha resuelta desde su token, descartando cualquier
 * `pacienteId` del query string.
 *
 * Enviarlo desde aqui seria, en el mejor caso, ruido que el servidor ignora; y
 * en el peor, la señal equivocada a quien lea este codigo manana — que el
 * cliente decide de quien son los datos. No los decide: los decide el token.
 */
export const listarMisCitas = (
  signal?: AbortSignal,
): Promise<PaginaRespuesta<CitaRespuesta>> =>
  api.get<PaginaRespuesta<CitaRespuesta>>(
    `/citas${consulta({ tamanoPagina: TAMANO_PAGINA_MAXIMO })}`,
    signal,
  );

/**
 * Presupuestos ofrecidos al PROPIO titular. Mismo criterio que `listarMisCitas`:
 * sin `pacienteId`, porque lo impone el servidor desde el token.
 */
export const listarMisPresupuestos = (
  signal?: AbortSignal,
): Promise<PaginaRespuesta<PresupuestoRespuesta>> =>
  api.get<PaginaRespuesta<PresupuestoRespuesta>>(
    `/presupuestos${consulta({ tamanoPagina: TAMANO_PAGINA_MAXIMO })}`,
    signal,
  );

// ---------------------------------------------------------------------------
// Recepcionistas
// ---------------------------------------------------------------------------

/**
 * Directorio del equipo de recepcion.
 *
 * SIN `?texto=`, a diferencia del padron: el modelo no guarda ningun dato por el
 * que buscar —el DTO del backend lo dice—, asi que un buscador aqui no tendria
 * contra que comparar.
 *
 * Admite SUPERADMIN y RECEPCIONISTA. **Sin ODONTOLOGO**, al reves que el cuadro
 * de doctores: un odontologo necesita el listado de doctores para derivar a un
 * paciente, y no tiene motivo clinico ni administrativo para enumerar al
 * personal de mostrador (minimo privilegio).
 */
export const listarRecepcionistas = (
  pagina = 1,
  signal?: AbortSignal,
): Promise<PaginaRespuesta<RecepcionistaRespuesta>> =>
  api.get<PaginaRespuesta<RecepcionistaRespuesta>>(
    `/recepcionistas${consulta({ pagina, tamanoPagina: TAMANO_PAGINA_PADRON })}`,
    signal,
  );

/** Alta de perfil de recepcion. Solo SUPERADMIN: asignar personal es un acto administrativo. */
export const crearRecepcionista = (
  cuerpo: CrearRecepcionista,
): Promise<RecepcionistaRespuesta> =>
  api.post<RecepcionistaRespuesta>('/recepcionistas', cuerpo);

/**
 * Revocacion del perfil. Solo SUPERADMIN. Responde 204 sin cuerpo.
 *
 * ES LA UNICA OPERACION DE BORRADO REAL DEL SISTEMA, y conviene saber por que se
 * permite justo aqui: ninguna tabla referencia `recepcionistas` y el perfil no
 * documenta ningun acto medico. En Pacientes y Doctores no existe, porque sus
 * filas sostienen historial clinico y financiero.
 *
 * BORRAR EL PERFIL NO DESACTIVA LA CUENTA. `usuarios.rol` y `usuarios.activo`
 * siguen donde estaban, y el backend lo declara explicitamente: impedir el
 * acceso de esa persona es competencia del modulo de identidad
 * (`PATCH /usuarios/:id/estado`). La pantalla tiene que decirlo — quien revoque
 * un perfil creyendo que cierra un acceso se estaria equivocando.
 */
export const eliminarRecepcionista = (id: string): Promise<void> =>
  api.delete<void>(`/recepcionistas/${id}`);
