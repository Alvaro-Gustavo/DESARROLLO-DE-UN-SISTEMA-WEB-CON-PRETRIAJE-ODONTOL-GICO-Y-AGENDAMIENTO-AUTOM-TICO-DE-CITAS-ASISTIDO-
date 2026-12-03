import { api } from '@/lib/http/cliente';
import type {
  MiSolicitudReprogramacion,
  PaginaRespuesta,
  ResolucionRespuesta,
  ResolverReprogramacion,
  SolicitudPendienteRespuesta,
  SolicitudReprogramacionRespuesta,
} from '@/types/api';

/**
 * Tramite de reprogramacion: las dos mitades (RN-12, RN-13, RF-11, RF-12).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * TRES RUTAS, DOS PREFIJOS, Y LA ASIMETRIA ES DELIBERADA
 * ────────────────────────────────────────────────────────────────────────────
 *
 *   POST  /citas/:id/reprogramaciones        la pide el PACIENTE
 *   GET   /reprogramaciones                  la lee RECEPCION
 *   PATCH /reprogramaciones/:id/resolucion   la resuelve RECEPCION
 *
 * La primera cuelga de `citas` porque solicitar es una accion SOBRE una cita
 * concreta, cuyo identificador es parte de la direccion. Las otras dos no lo
 * son: una coleccion que atraviesa todas las citas de la clinica no tiene un
 * `:id` de cita en la pregunta, y el PATCH actua sobre el TRAMITE, del que la
 * cita se deduce.
 *
 * `reprogramaciones` SE AÑADIO A `next.config.ts` EN ESTA MISMA OPERACION. Sin
 * ese prefijo las dos ultimas devolverian el HTML del 404 de Next donde esta
 * capa espera JSON, y el sintoma seria un error de parseo muy lejos de la causa
 * —el aviso esta escrito en los dos sitios porque no da error de compilacion—.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * NO HAY CLAVE DE IDEMPOTENCIA EN NINGUNA DE LAS TRES, AL CONTRARIO QUE EL COBRO
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Y no es un olvido, es que aqui la repeticion ya es inocua por construccion:
 *
 *   El POST  lo frena `idx_solicitud_reprog_una_pendiente`, un indice unico
 *            parcial sobre `cita_id WHERE estado = 'PENDIENTE'`. Un segundo envio
 *            del mismo boton no abre dos tramites: recibe 409.
 *   El PATCH lleva `estado = 'PENDIENTE'` en el WHERE de su UPDATE, asi que un
 *            doble clic no resuelve dos veces: el segundo recibe 409.
 *
 * El cobro necesitaba la clave porque era un INSERT en un libro append-only,
 * donde repetir SI duplicaba. Aqui la garantia la da el esquema, que es mejor.
 */

/**
 * El paciente pide mover su cita (RF-11).
 *
 * EL CUERPO LLEVA SOLO EL MOTIVO, y lo que falta es lo que importa:
 *
 *   `citaId`        va en la ruta. Tenerlo tambien en el cuerpo permitiria
 *                   enviarlos distintos, y habria que decidir cual gana.
 *   `solicitadoPor` sale del token. Si el cliente pudiera enviarlo, un paciente
 *                   firmaria una solicitud con el identificador de otro: la fila
 *                   diria que la pidio quien no la pidio, y la tabla existe
 *                   precisamente para ser trazable.
 *   `estado`        lo pone el DEFAULT de la columna. Aceptarlo permitiria crear
 *                   una solicitud ya APROBADA, saltandose el tramite entero.
 *
 * Con `forbidNonWhitelisted` activo en el backend, enviar cualquiera de los tres
 * no se ignora: da 400.
 *
 * DEVUELVE 201 porque crea un recurso. Es la diferencia con la confirmacion de
 * pago, que es 200 porque lo que cambia es el estado de algo que ya existia.
 */
export const solicitarReprogramacion = (
  citaId: string,
  motivo: string,
): Promise<SolicitudReprogramacionRespuesta> =>
  api.post<SolicitudReprogramacionRespuesta>(
    `/citas/${citaId}/reprogramaciones`,
    { motivo },
  );

/**
 * La bandeja de recepcion: tramites pendientes, los mas antiguos primero.
 *
 * EL ORDEN NO ES UN PARAMETRO, y el backend lo documenta: una bandeja que se
 * pueda ordenar por «mas recientes» invita a atender lo ultimo que llego, y un
 * tramite que envejece es un paciente esperando una llamada mientras su cita se
 * acerca — hasta que el plazo la vuelve irresoluble. No se envia `orden` porque
 * no existe.
 *
 * TAMPOCO HAY FILTRO DE ESTADO. La bandeja es, por definicion, la de lo
 * PENDIENTE. El historial —quien resolvio que, y como— seria otra pantalla con
 * otras decisiones de privacidad, y sera su propio endpoint cuando haga falta.
 */
/** Las solicitudes del paciente autenticado, mas recientes primero. */
export const listarMisReprogramaciones = (
  signal?: AbortSignal,
): Promise<MiSolicitudReprogramacion[]> =>
  api.get<MiSolicitudReprogramacion[]>('/reprogramaciones/mias', signal);

export const listarReprogramacionesPendientes = (
  pagina: number,
  tamanoPagina: number,
  signal?: AbortSignal,
): Promise<PaginaRespuesta<SolicitudPendienteRespuesta>> =>
  api.get<PaginaRespuesta<SolicitudPendienteRespuesta>>(
    `/reprogramaciones?pagina=${pagina}&tamanoPagina=${tamanoPagina}`,
    signal,
  );

/**
 * Recepcion resuelve: aprobar moviendo la cita, o rechazar con explicacion.
 *
 * PATCH Y NO POST aunque la aprobacion CREE una cita: lo que el cliente pide
 * modificar es el tramite identificado en la ruta, y la cita nueva es la
 * consecuencia, no el recurso solicitado. Mismo criterio que la confirmacion de
 * pago, cuyo asiento tampoco la convirtio en un 201.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * LA APROBACION NO ACTUALIZA LA FECHA: CANCELA LA CITA Y CREA UNA SUCESORA
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Quien llame a esto tiene que saberlo, porque cambia lo que la pantalla debe
 * hacer despues: la cita original queda CANCELADA y la respuesta trae el
 * `citaNuevaId` de la que acaba de existir, encadenada por `cita_origen_id`.
 *
 * Un UPDATE en sitio habria borrado la hora original —`citas` admite UPDATE— y
 * con ella la respuesta a «¿a que hora era antes?», que es justo lo que una
 * regla «trazable» no puede permitirse perder.
 *
 * EL ADELANTO NO SE MUEVE NI SE REASIENTA. El asiento de `transacciones` sigue
 * apuntando a la cita de origen y el saldo del paciente no cambia, porque el
 * ledger es por paciente y el dinero no se movio: se movio la cita. Ver el
 * bloque de `reprogramaciones.errors.ts` en el backend.
 */
export const resolverReprogramacion = (
  solicitudId: string,
  cuerpo: ResolverReprogramacion,
): Promise<ResolucionRespuesta> =>
  api.patch<ResolucionRespuesta>(
    `/reprogramaciones/${solicitudId}/resolucion`,
    cuerpo,
  );
