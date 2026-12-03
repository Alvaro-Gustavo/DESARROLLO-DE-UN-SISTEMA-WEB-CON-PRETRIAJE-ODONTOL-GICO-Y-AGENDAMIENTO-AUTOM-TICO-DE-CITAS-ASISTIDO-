import type { EstadoCita } from '@/types/api';

/**
 * Reglas de la reprogramacion, como funciones puras (RN-12, RN-13).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * ESTE ARCHIVO NO AUTORIZA NADA, Y CONVIENE LEERLO ANTES DE USARLO
 * ────────────────────────────────────────────────────────────────────────────
 *
 * La regla la impone `PoliticaDeReprogramacion` en el dominio del backend. Esto
 * es un ESPEJO cuyo unico proposito es evitar un viaje inutil a la API: si
 * faltan menos de 24 h, el boton se deshabilita y se explica la politica, en vez
 * de dejar que el paciente la descubra con un 403.
 *
 * Que sea un espejo tiene una consecuencia que hay que aceptar: si las dos
 * mitades discreparan, manda el servidor. Lo peor que puede pasar es que esta
 * pantalla deshabilite algo que el backend habria aceptado —el paciente llama a
 * la clinica, que es lo que haria igualmente—; lo que NO puede pasar es que
 * habilite algo que el backend rechaza sin que se le explique por que, y para eso
 * estan las traducciones de error de `use-reprogramaciones`.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * NO SE PUEDE EVALUAR RN-13 AQUI, Y ES UNA LIMITACION REAL DEL CONTRATO
 * ────────────────────────────────────────────────────────────────────────────
 *
 * El tope de dos reprogramaciones depende de `citas.veces_reprogramada`, y
 * `CitaRespuesta` **no trae ese campo**. Asi que el cliente puede comprobar el
 * estado y el plazo, pero no el limite: la tercera solicitud sobre una misma
 * cadena sale habilitada y el servidor la rechaza.
 *
 * Es el caso menos frecuente de los tres —exige dos reprogramaciones aprobadas
 * antes— y su rechazo es un **403 con mensaje de dominio**: el filtro global del
 * backend deja pasar el texto de los 403 y los 503, asi que el paciente lee que
 * ya se reprogramo el maximo de veces y no una categoria vacia. Por eso se deja
 * asi en vez de ampliar el contrato de la cita: el coste de la limitacion lo paga
 * un error bien explicado, no un dato equivocado en pantalla.
 */

/**
 * RN-12: anticipacion minima para pedir un cambio de fecha.
 *
 * El mismo numero que `PoliticaDeReprogramacion.ANTICIPACION_MINIMA_HORAS`. Esta
 * duplicado porque no hay codigo compartido entre los dos repositorios, y es la
 * clase de duplicacion que hay que declarar: si el backend lo cambiara, esta
 * constante quedaria mintiendo. El sintoma seria benigno —un boton deshabilitado
 * de mas o de menos, con el servidor decidiendo igualmente— y por eso se acepta.
 */
export const ANTICIPACION_MINIMA_HORAS = 24;

/**
 * Los unicos estados desde los que se puede pedir un cambio.
 *
 * Son los dos que el backend admite, y el motivo de cada exclusion importa:
 *
 *   AGENDADA / CONFIRMADA  la cita es firme y futura: hay algo que mover.
 *
 *   RESERVADA   NO: todavia no esta pagada y tiene su propio reloj (RN-05). Lo
 *               que corresponde es dejarla expirar o cancelarla y reservar otra
 *               franja, no abrir un tramite que alguien tenga que coordinar.
 *
 *   CHECKIN / EN_ATENCION   el paciente ya esta en el consultorio.
 *
 *   COMPLETADA / CANCELADA / NO_ASISTIO / EXPIRADA   ya terminaron.
 */
export const ESTADOS_REPROGRAMABLES: readonly EstadoCita[] = [
  'AGENDADA',
  'CONFIRMADA',
] as const;

/** Por que no se puede pedir el cambio. Cada uno lleva a una frase distinta. */
export type MotivoDeBloqueo = 'ESTADO_NO_REPROGRAMABLE' | 'FUERA_DE_PLAZO';

export type VeredictoDeSolicitud =
  | { readonly permitida: true }
  | { readonly permitida: false; readonly motivo: MotivoDeBloqueo };

/**
 * Horas que faltan hasta el inicio de la cita. Negativo si ya paso.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * NINGUNA ZONA HORARIA PARTICIPA EN ESTA CUENTA, Y ESO ES LA GARANTIA
 * ────────────────────────────────────────────────────────────────────────────
 *
 * `new Date(iso).getTime()` y `ahora.getTime()` son los dos milisegundos desde
 * la epoca: INSTANTES absolutos. Su resta es una duracion, y una duracion no
 * tiene zona. Da lo mismo que el navegador este en La Paz o en Katmandu, o que
 * el sistema operativo cruce un cambio de horario de verano dentro del plazo.
 *
 * LA VIA EQUIVOCADA SERIA COMPARAR DIAS DE CALENDARIO —«la cita es pasado
 * mañana, asi que hay mas de 24 h»— porque «pasado mañana a las 08:00» puede
 * estar a 20 h o a 48 h segun la hora actual. Es la misma clase de error que
 * `lib/fecha.ts` documenta para los limites del dia, y es la razon por la que
 * esta funcion no toca `getHours`, `getDate` ni ningun componente local.
 *
 * NO SE REDONDEA. Devolver un `Math.floor` convertiria 23 h 59 min en 23 y
 * 24 h 0 min 1 s en 24: dos citas con veredictos distintos darian el mismo
 * numero, y el umbral dejaria de ser comprobable. El redondeo, si hace falta, es
 * cosa de quien lo muestra.
 */
export function horasHasta(inicioIso: string, ahora: Date = new Date()): number {
  const MILISEGUNDOS_POR_HORA = 3_600_000;

  return (
    (new Date(inicioIso).getTime() - ahora.getTime()) / MILISEGUNDOS_POR_HORA
  );
}

/**
 * ¿Hay plazo suficiente? El umbral EXACTO cuenta como suficiente.
 *
 * `>=` Y NO `>`, igual que `hayPlazoSuficiente` en el backend. Con exactamente
 * 24 h la regla dice «al menos 24 horas de anticipacion», y 24 son al menos 24.
 * La diferencia solo se manifiesta en un instante de ancho cero, pero si las dos
 * mitades no coincidieran la pantalla deshabilitaria justo lo que el servidor
 * acepta — y seria irreproducible.
 */
export function hayPlazoSuficiente(
  inicioIso: string,
  ahora: Date = new Date(),
): boolean {
  return horasHasta(inicioIso, ahora) >= ANTICIPACION_MINIMA_HORAS;
}

/** ¿El estado de la cita admite que se pida moverla? */
export const esEstadoReprogramable = (estado: EstadoCita): boolean =>
  ESTADOS_REPROGRAMABLES.includes(estado);

/**
 * El veredicto completo que la pantalla necesita para pintar el boton.
 *
 * EL ORDEN DE LAS DOS COMPROBACIONES NO ES INDIFERENTE: se mira primero el
 * estado y despues el plazo. Una cita cancelada a la que faltan 10 h no esta
 * «fuera de plazo» —no se puede reprogramar en absoluto—, y decirle al paciente
 * que avise antes la proxima vez seria una explicacion falsa. Es el mismo orden
 * que sigue `PoliticaDeReprogramacion.evaluar`.
 */
export function puedeSolicitarReprogramacion(
  cita: { readonly estado: EstadoCita; readonly fechaHoraInicio: string },
  ahora: Date = new Date(),
): VeredictoDeSolicitud {
  if (!esEstadoReprogramable(cita.estado)) {
    return { permitida: false, motivo: 'ESTADO_NO_REPROGRAMABLE' };
  }

  if (!hayPlazoSuficiente(cita.fechaHoraInicio, ahora)) {
    return { permitida: false, motivo: 'FUERA_DE_PLAZO' };
  }

  return { permitida: true };
}

/**
 * Lo que se le dice al paciente cuando el boton esta deshabilitado.
 *
 * SE EXPLICA LA POLITICA, no se dice «no disponible». Un boton gris sin motivo
 * hace que el paciente llame a la clinica a preguntar, que es precisamente la
 * llamada que esta pantalla existe para ahorrar.
 */
export const MOTIVO_DE_BLOQUEO_EN_PALABRAS: Record<MotivoDeBloqueo, string> = {
  ESTADO_NO_REPROGRAMABLE:
    'Solo se puede pedir un cambio de fecha en citas agendadas o confirmadas.',
  FUERA_DE_PLAZO:
    'Faltan menos de ' +
    String(ANTICIPACION_MINIMA_HORAS) +
    ' horas para esta cita. Llame a la clinica para ver que se puede hacer.',
};

/**
 * Duracion de la cita de una solicitud, en minutos, a partir de su franja.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * ES LA UNICA RESTA DE FECHAS QUE EL CLIENTE HACE SOBRE UNA FRANJA, Y POR QUE
 * ────────────────────────────────────────────────────────────────────────────
 *
 * El dialogo de confirmacion de pago documenta justo lo contrario: ahi la
 * duracion se lee de `cita.duracionMinutos` y NO se resta, porque el rango es
 * semiabierto `[inicio, fin)` y restarlo en el cliente seria una segunda
 * implementacion de esa regla.
 *
 * Aqui no hay alternativa: `SolicitudPendienteRespuesta` trae `citaInicio` y
 * `citaFin` pero no la duracion. Y la resta es correcta para este uso concreto
 * —la franja ES el intervalo, asi que su longitud es la duracion— porque lo unico
 * que se hace con el numero es pedir huecos donde quepa un tratamiento de ese
 * largo. El fin de la cita nueva lo calcula el BACKEND desde la cita original: el
 * cuerpo del PATCH no admite `fechaHoraFin`, asi que un error aqui no puede
 * guardar una franja mal medida, solo ofrecer huecos de mas o de menos.
 */
export function duracionDeLaSolicitud(
  citaInicio: string,
  citaFin: string,
): number {
  return Math.round(
    (new Date(citaFin).getTime() - new Date(citaInicio).getTime()) / 60_000,
  );
}
