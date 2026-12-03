import { api } from '@/lib/http/cliente';
import type {
  AgendarCita,
  CitaRespuesta,
  CrearPresupuesto,
  DoctorListadoRespuesta,
  EstadoCita,
  EstadoPresupuesto,
  PacienteRespuesta,
  PaginaRespuesta,
  PresupuestoRespuesta,
  RegistrarMovimiento,
  TipoTratamientoRespuesta,
  TransaccionRespuesta,
} from '@/types/api';

/**
 * Llamadas del panel de recepcion.
 *
 * Agrupadas por recurso en un solo archivo porque la pantalla las usa
 * entrelazadas —una agenda necesita citas, doctores, pacientes y catalogo a la
 * vez— y repartirlas en cinco modulos obligaria a saltar entre ellos para leer
 * un contrato que se entiende de corrido.
 */

/** Techo de pagina del backend (`TAMANO_PAGINA_MAXIMO`). */
export const TAMANO_PAGINA_MAXIMO = 100;

function consulta(parametros: Record<string, string | number | undefined>): string {
  const partes = Object.entries(parametros)
    .filter(([, valor]) => valor !== undefined && valor !== '')
    .map(
      ([clave, valor]) =>
        `${encodeURIComponent(clave)}=${encodeURIComponent(String(valor))}`,
    );

  return partes.length === 0 ? '' : `?${partes.join('&')}`;
}

// ---------------------------------------------------------------------------
// Citas
// ---------------------------------------------------------------------------

export interface FiltroDeCitas {
  readonly doctorId?: string;
  readonly pacienteId?: string;
  readonly estado?: EstadoCita;
  /** ISO con zona. Construir SIEMPRE con `limitesDelDia`, nunca "YYYY-MM-DD". */
  readonly desde?: string;
  readonly hasta?: string;
}

/**
 * Citas del rango pedido.
 *
 * Se piden SIN filtrar por doctor aunque la agenda muestre varios: un solo
 * viaje trae el dia completo y el reparto por columnas se hace en el navegador.
 * Con una peticion por doctor, cambiar de dia dispararia tres llamadas que
 * pueden volver desordenadas y pintar columnas de instantes distintos.
 */
export const listarCitas = (
  filtro: FiltroDeCitas,
  signal?: AbortSignal,
): Promise<PaginaRespuesta<CitaRespuesta>> =>
  api.get<PaginaRespuesta<CitaRespuesta>>(
    `/citas${consulta({ ...filtro, tamanoPagina: TAMANO_PAGINA_MAXIMO })}`,
    signal,
  );

export const agendarCita = (cuerpo: AgendarCita): Promise<CitaRespuesta> =>
  api.post<CitaRespuesta>('/citas', cuerpo);

/**
 * Transicion de estado de una cita.
 *
 * El estado destino sale de `transicionesPermitidas` de la propia cita, no de
 * una lista escrita en el cliente.
 */
export const cambiarEstadoDeCita = (
  id: string,
  estado: EstadoCita,
): Promise<CitaRespuesta> =>
  api.patch<CitaRespuesta>(`/citas/${id}/estado`, { estado });

// ---------------------------------------------------------------------------
// Pacientes, doctores y catalogo
// ---------------------------------------------------------------------------

/**
 * Busqueda de pacientes EN EL SERVIDOR.
 *
 * `?texto=` existe en la API, y aqui si se usa —al reves que en el catalogo de
 * tratamientos, donde se filtra en cliente—. La diferencia es el tamaño: el
 * catalogo de un odontologo son decenas de lineas y cabe entero; el padron de
 * pacientes de una clinica no, y traerlo para filtrarlo en el navegador seria
 * descargar la base de datos para buscar un apellido.
 */
export const buscarPacientes = (
  texto: string,
  signal?: AbortSignal,
): Promise<PaginaRespuesta<PacienteRespuesta>> =>
  api.get<PaginaRespuesta<PacienteRespuesta>>(
    `/pacientes${consulta({ texto, tamanoPagina: 10 })}`,
    signal,
  );

export const obtenerPaciente = (
  id: string,
  signal?: AbortSignal,
): Promise<PacienteRespuesta> =>
  api.get<PacienteRespuesta>(`/pacientes/${id}`, signal);

export const listarDoctores = (
  signal?: AbortSignal,
): Promise<PaginaRespuesta<DoctorListadoRespuesta>> =>
  api.get<PaginaRespuesta<DoctorListadoRespuesta>>(
    `/doctores${consulta({ tamanoPagina: TAMANO_PAGINA_MAXIMO })}`,
    signal,
  );

/**
 * Catalogo ofertable de un doctor.
 *
 * `activo=true` no es cosmetico: un tratamiento retirado sigue existiendo para
 * las citas historicas que lo referencian, pero ofrecerlo al agendar algo nuevo
 * seria vender lo que el odontologo dio de baja.
 */
export const listarCatalogoOfertable = (
  doctorId: string,
  signal?: AbortSignal,
): Promise<PaginaRespuesta<TipoTratamientoRespuesta>> =>
  api.get<PaginaRespuesta<TipoTratamientoRespuesta>>(
    `/tipos-tratamiento${consulta({
      doctorId,
      activo: 'true',
      tamanoPagina: TAMANO_PAGINA_MAXIMO,
    })}`,
    signal,
  );

// ---------------------------------------------------------------------------
// Caja: presupuestos y ledger
// ---------------------------------------------------------------------------

export interface FiltroDePresupuestos {
  readonly pacienteId?: string;
  readonly estado?: EstadoPresupuesto;
}

/**
 * Presupuestos emitidos.
 *
 * OJO CON `?estado=VENCIDO`: devuelve siempre vacio. El estado VENCIDO se DERIVA
 * comparando la fecha de vencimiento con el reloj y nunca se escribe en la
 * columna, asi que el filtro llega a un `WHERE` que no puede coincidir. Es deuda
 * registrada del backend; la pantalla filtra por vencimiento en cliente usando
 * el campo `vencido` de cada fila.
 */
export const listarPresupuestos = (
  filtro: FiltroDePresupuestos,
  signal?: AbortSignal,
): Promise<PaginaRespuesta<PresupuestoRespuesta>> =>
  api.get<PaginaRespuesta<PresupuestoRespuesta>>(
    `/presupuestos${consulta({ ...filtro, tamanoPagina: TAMANO_PAGINA_MAXIMO })}`,
    signal,
  );

/**
 * Emite un presupuesto nuevo.
 *
 * NO ES REVERSIBLE DE LA FORMA HABITUAL. `presupuestos` no expone DELETE: una
 * oferta emitida por error se rechaza —`PATCH /:id/estado`—, no se borra, porque
 * el historial comercial de lo que se ofreció a un paciente es parte del
 * registro. Por eso esta llamada no lleva actualizacion optimista.
 *
 * EL VENCIMIENTO NO SE ENVIA. Lo calcula el backend desde su reloj: permitir que
 * el cliente lo fijara dejaria emitir ofertas ya vencidas o eternas. Y por eso
 * `estado: VENCIDO` no se almacena nunca — se deriva al leer.
 *
 * TODOS LOS TRATAMIENTOS DEBEN SER DEL MISMO DOCTOR. El catalogo esta aislado
 * por odontologo (`@@unique([doctorId, nombre])`), asi que mezclar lineas de dos
 * catalogos produce un 4xx del backend. La pantalla lo impide antes, dejando
 * elegir un solo doctor por presupuesto.
 */
export const crearPresupuesto = (
  cuerpo: CrearPresupuesto,
): Promise<PresupuestoRespuesta> =>
  api.post<PresupuestoRespuesta>('/presupuestos', cuerpo);

/**
 * Avance por la maquina de estados del presupuesto: enviar, aceptar o rechazar.
 *
 * EL ESTADO DESTINO SALE DE `transicionesPermitidas` DE LA PROPIA FILA, nunca de
 * una lista escrita en el cliente. El backend publica esa lista precisamente para
 * que la interfaz no replique la maquina de estados — que es como las dos copias
 * acaban divergiendo.
 *
 * QUE SEA UNA TRANSICION LEGAL NO SIGNIFICA QUE QUIEN MIRA PUEDA HACERLA, y esa
 * es la parte que `transicionesPermitidas` NO dice: depende del rol y, para
 * ENVIADO, de si el solicitante es el odontologo que lo emitio. Hay una
 * segregacion de funciones deliberada detras — quien fija el precio no declara
 * ademas que el paciente lo acepto— y el filtro por rol vive en el componente.
 * Aqui solo viaja la peticion.
 */
export const cambiarEstadoDePresupuesto = (
  id: string,
  estado: EstadoPresupuesto,
): Promise<PresupuestoRespuesta> =>
  api.patch<PresupuestoRespuesta>(`/presupuestos/${id}/estado`, { estado });

export const listarTransacciones = (
  pacienteId: string,
  signal?: AbortSignal,
): Promise<PaginaRespuesta<TransaccionRespuesta>> =>
  api.get<PaginaRespuesta<TransaccionRespuesta>>(
    `/transacciones${consulta({ pacienteId, tamanoPagina: TAMANO_PAGINA_MAXIMO })}`,
    signal,
  );

/**
 * Registra un movimiento en el ledger.
 *
 * ESCRITURA IRREVERSIBLE. La tabla esta protegida por triggers que rechazan
 * UPDATE, DELETE y TRUNCATE con SQLSTATE 23001 —verificado empiricamente por SQL
 * directo—, asi que un asiento equivocado no se corrige: se compensa con un
 * AJUSTE, y eso solo puede hacerlo un SUPERADMIN.
 *
 * Es la razon por la que esta llamada NO lleva actualizacion optimista.
 */
export const registrarMovimiento = (
  cuerpo: RegistrarMovimiento,
): Promise<TransaccionRespuesta> =>
  api.post<TransaccionRespuesta>('/transacciones', cuerpo);
