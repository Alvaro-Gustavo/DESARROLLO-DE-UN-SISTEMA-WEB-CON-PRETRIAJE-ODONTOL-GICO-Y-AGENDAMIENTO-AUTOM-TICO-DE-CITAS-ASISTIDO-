import type { FechaISO } from '@/types/api';

/**
 * Fechas y horas de la agenda, en un solo sitio.
 *
 * ESTE ARCHIVO EXISTE POR UN ERROR CONCRETO QUE ESTUVO A PUNTO DE COMETERSE, y
 * conviene dejarlo escrito porque no salta a la vista.
 *
 * Las columnas de `citas` son `timestamptz`: guardan un INSTANTE absoluto, no
 * una hora de pared. El backend responde en UTC —la cita sembrada en desarrollo
 * llega como `2026-10-01T09:00:00.000Z`—, y en Bolivia (UTC−4) eso son las 05:00
 * de la manana.
 *
 * La via comoda para pedir "la agenda del 1 de octubre" seria mandar
 * `desde=2026-10-01` y `hasta=2026-10-02`. Esas cadenas se interpretan como
 * medianoche UTC, que aqui son las 20:00 del dia ANTERIOR. El resultado: las
 * citas de la tarde-noche local aparecen en el dia siguiente y las primeras
 * horas del dia se pierden. Y no falla de forma visible — simplemente muestra
 * la agenda equivocada, que es la peor manera de fallar en un mostrador.
 *
 * Por eso todo lo que cruza la frontera de la API pasa por aqui: los limites del
 * dia se calculan en la zona del NAVEGADOR y se serializan con `toISOString()`,
 * que siempre emite el sufijo `Z`.
 */

/** Minutos que se consideran una "hora" completa en la rejilla de la agenda. */
export const MINUTOS_POR_HORA = 60;

/** Primera y ultima hora que pinta la rejilla. Fuera de eso, la cita se apila. */
export const HORA_INICIO_AGENDA = 7;
export const HORA_FIN_AGENDA = 21;

/** `YYYY-MM-DD` de una fecha, en la zona local y no en UTC. */
export function aClaveDeDia(fecha: Date): string {
  const anio = fecha.getFullYear();
  const mes = String(fecha.getMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}

/** `YYYY-MM-DD` (local) -> `Date` a medianoche LOCAL de ese dia. */
export function desdeClaveDeDia(clave: string): Date {
  const [anio = 0, mes = 1, dia = 1] = clave.split('-').map(Number);
  return new Date(anio, mes - 1, dia, 0, 0, 0, 0);
}

/**
 * Limites de un dia local, ya en ISO con zona, listos para `?desde=&hasta=`.
 *
 * `hasta` es el instante inicial del dia siguiente. El rango es semiabierto
 * `[inicio, fin)` igual que el `EXCLUDE` del backend usa `'[)'`: asi una cita
 * que empieza exactamente a medianoche pertenece a un solo dia y no a dos.
 */
export function limitesDelDia(dia: Date): { desde: FechaISO; hasta: FechaISO } {
  const inicio = new Date(dia);
  inicio.setHours(0, 0, 0, 0);

  const fin = new Date(inicio);
  fin.setDate(fin.getDate() + 1);

  return { desde: inicio.toISOString(), hasta: fin.toISOString() };
}

/** Suma dias a una fecha sin mutar la original. */
export function sumarDias(fecha: Date, dias: number): Date {
  const copia = new Date(fecha);
  copia.setDate(copia.getDate() + dias);
  return copia;
}

export const esHoy = (fecha: Date): boolean =>
  aClaveDeDia(fecha) === aClaveDeDia(new Date());

/** "jueves, 1 de octubre de 2026" — para el encabezado de la agenda. */
export const formatearDiaLargo = (fecha: Date): string =>
  new Intl.DateTimeFormat('es-BO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(fecha);

/** "09:00" en la zona del navegador, a partir de un instante ISO del backend. */
export const formatearHora = (instante: FechaISO): string =>
  new Intl.DateTimeFormat('es-BO', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(instante));

/** "01/10/2026 09:00" — para listados donde el dia no se sobreentiende. */
export const formatearFechaYHora = (instante: FechaISO): string =>
  new Intl.DateTimeFormat('es-BO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(instante));

/** "01/10/2026" — para fechas sin hora, como el vencimiento de un presupuesto. */
export const formatearFecha = (instante: FechaISO): string =>
  new Intl.DateTimeFormat('es-BO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(instante));

/**
 * Instante ISO a partir del dia elegido y una hora local `HH:mm`.
 *
 * Construye un `Date` LOCAL y lo serializa: el navegador aplica su propio
 * desfase horario, que es justo lo que se quiere. Recepcion teclea "09:00"
 * pensando en la hora del consultorio, no en UTC.
 */
export function instanteDesde(dia: Date, horaLocal: string): FechaISO {
  const [horas = 0, minutos = 0] = horaLocal.split(':').map(Number);
  const fecha = new Date(dia);
  fecha.setHours(horas, minutos, 0, 0);
  return fecha.toISOString();
}

/**
 * Fin de una cita = inicio + duracion del tratamiento.
 *
 * El backend NO calcula esto: acepta el `fechaHoraFin` que le manden. Si el
 * cliente lo calcula mal, la franja reservada no coincide con lo que dura el
 * tratamiento y la base lo guarda sin protestar. Centralizarlo aqui es lo que
 * impide que dos pantallas lo calculen de dos maneras.
 */
export function finDeLaCita(
  inicioISO: FechaISO,
  duracionMinutos: number,
): FechaISO {
  return new Date(
    new Date(inicioISO).getTime() + duracionMinutos * 60_000,
  ).toISOString();
}

/** Minutos transcurridos desde medianoche local. Posiciona el bloque. */
export function minutosDesdeMedianoche(instante: FechaISO): number {
  const fecha = new Date(instante);
  return fecha.getHours() * 60 + fecha.getMinutes();
}

/**
 * ¿Se solapan dos franjas? Intervalos semiabiertos `[inicio, fin)`.
 *
 * ESTO NO ES LA GARANTIA DEL SISTEMA, y decirlo importa. La garantia es el
 * `EXCLUDE USING gist` de PostgreSQL, que ya se verifico empiricamente contra
 * cruce, contencion y envoltura. Esta funcion solo permite avisar ANTES de
 * enviar, con las citas que el navegador ya tiene cargadas.
 *
 * Dos recepcionistas trabajando a la vez pueden pasar los dos esta comprobacion
 * y solo una ganar la franja: la otra recibira el 409 del motor, y esa es la
 * respuesta correcta. El aviso previo es cortesia; la verdad esta en la base.
 *
 * Los limites tocandose NO se solapan: una cita que termina a las 10:00 y otra
 * que empieza a las 10:00 son contiguas, igual que el `'[)'` del constraint.
 */
export function seSolapan(
  aInicio: FechaISO,
  aFin: FechaISO,
  bInicio: FechaISO,
  bFin: FechaISO,
): boolean {
  return (
    new Date(aInicio).getTime() < new Date(bFin).getTime() &&
    new Date(bInicio).getTime() < new Date(aFin).getTime()
  );
}
