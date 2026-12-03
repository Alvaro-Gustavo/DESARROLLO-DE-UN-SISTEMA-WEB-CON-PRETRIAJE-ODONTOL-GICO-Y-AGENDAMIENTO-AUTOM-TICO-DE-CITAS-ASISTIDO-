import { Prisma } from '@prisma/client';

/**
 * Coordinacion de las escrituras concurrentes sobre la agenda de un odontologo.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * POR QUE HACE FALTA, SI EL `EXCLUDE` YA IMPIDE LA DOBLE RESERVA
 * ────────────────────────────────────────────────────────────────────────────
 *
 * El `EXCLUDE USING gist` de `citas` nunca permitio dos citas cruzadas: eso no
 * esta en duda. Lo que falla es COMO pierde el perdedor. PostgreSQL **inserta
 * primero** la entrada en el indice GiST y **despues** busca conflictos,
 * esperando a cualquier entrada no confirmada que solape. Con dos inserciones
 * simultaneas en la misma franja, cada una ya puso la suya y cada una espera a la
 * otra: espera mutua, que el motor resuelve matando a una con **40P01, «deadlock
 * detected»**, en vez del 23P01 del EXCLUDE que los adaptadores traducen a 409.
 * Sin mas, el perdedor recibia un 500.
 *
 * Paso dos veces. Primero en la aprobacion de reprogramaciones (una ejecucion de
 * cada dos), y despues en `POST /citas`, donde es raro pero real: medido el
 * 2026-10-08, 1 ronda de cada 30 de ocho peticiones simultaneas a la misma
 * franja, y en esa ronda siete de las ocho salieron con 500.
 *
 * `pg_advisory_xact_lock` convierte la espera mutua en una COLA: la segunda
 * transaccion espera a que la primera confirme, y entonces su insercion choca
 * contra una fila ya confirmada y recibe el 23P01 de siempre, con su mensaje
 * correcto («esa franja esta ocupada»).
 *
 * LA GRANULARIDAD ES EL ODONTOLOGO, exactamente la del invariante: el EXCLUDE
 * dice que un doctor no puede estar en dos sitios a la vez. No estorba a las
 * escrituras sobre la agenda de otros profesionales, que es lo que haria un
 * bloqueo global.
 *
 * TODO EL QUE INSERTA CITAS DEBE TOMARLO, y por eso vive aqui y no en un modulo:
 * citas y reprogramaciones comparten la misma clave, asi que un agendamiento y
 * una aprobacion hacia el mismo doctor tambien hacen cola entre si.
 */

/**
 * Espacio de nombres de los bloqueos de asesoria sobre la agenda.
 *
 * `pg_advisory_xact_lock` toma dos enteros: este, que distingue «agenda» de
 * cualquier otro uso futuro de bloqueos de asesoria en el sistema, y el hash del
 * odontologo. Un numero arbitrario pero FIJO: si cambiara, dos despliegues
 * distintos del mismo codigo dejarian de coordinarse entre si.
 */
const AMBITO_BLOQUEO_AGENDA = 1912;

/**
 * Los dos SQLSTATE con los que el motor aborta por concurrencia.
 *
 *   40P01  deadlock detected
 *   40001  serialization failure
 */
const SQLSTATES_DE_CONCURRENCIA = ['40P01', '40001'];

/**
 * Serializa, hasta el final de la transaccion `tx`, las escrituras sobre la
 * agenda de `doctorId`.
 *
 * SE LIBERA SOLO al confirmar o abortar la transaccion —eso es el `xact` del
 * nombre—, asi que no hay forma de dejarlo colgado. Fuera de una transaccion no
 * serviria de nada: se soltaria al terminar la propia sentencia.
 *
 * DOS DETALLES DE LA LLAMADA QUE COSTARON DOS INTENTOS, y los dos fallaban del
 * mismo modo —rompiendo la escritura entera, no solo la carrera—:
 *
 *   `::int4`  `pg_advisory_xact_lock` solo tiene dos sobrecargas, `(bigint)` y
 *             `(int4, int4)`, y Prisma envia un numero de JavaScript como
 *             `bigint`. Sin el casteo el motor responde «function
 *             pg_advisory_xact_lock(bigint, integer) does not exist» (42883).
 *
 *   `FROM`    la funcion devuelve `void`, y `$queryRaw` intenta deserializar las
 *             columnas del resultado: «Failed to deserialize column of type
 *             'void'». Invocandola como elemento de `FROM` y seleccionando un
 *             `true` en su lugar, el bloqueo se toma igual y no hay columna
 *             `void` que leer.
 */
export async function bloquearAgendaDelOdontologo(
  tx: Prisma.TransactionClient,
  doctorId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT true AS bloqueada FROM pg_advisory_xact_lock(${AMBITO_BLOQUEO_AGENDA}::int4, hashtext(${doctorId}))`;
}

/**
 * Reconoce un abort por concurrencia: deadlock o fallo de serializacion.
 *
 * Con el bloqueo de arriba no deberia ocurrir entre escrituras que lo toman,
 * pero sigue siendo posible frente a cualquiera que no lo tome, y la traduccion
 * es la diferencia entre un 409 —«vuelva a intentarlo»— y un 500 —«el servidor
 * se rompio»—.
 *
 * Se concatena el mensaje con `meta` porque el conector deja el texto del motor
 * en uno u otro sitio segun la version y el tipo de error: misma tecnica que el
 * reconocimiento del 23P01 en los adaptadores. Debe comprobarse DESPUES del
 * solapamiento: si una operacion fuera las dos cosas, lo informativo es que la
 * franja esta ocupada, no que hubo un cruce.
 */
export function esAbortoPorConcurrencia(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  const conMeta = error as Error & { meta?: unknown };
  const texto = `${error.message} ${JSON.stringify(conMeta.meta ?? '')}`;

  return SQLSTATES_DE_CONCURRENCIA.some((estado) => texto.includes(estado));
}
