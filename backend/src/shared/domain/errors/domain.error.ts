/**
 * Nucleo compartido del dominio: los errores que TODOS los modulos de negocio
 * necesitan.
 *
 * Por que aqui y no dentro de cada modulo: AllExceptionsFilter decide el codigo
 * HTTP con `instanceof`. Si cada modulo declarase su propia clase DomainError,
 * habria catorce clases distintas sin parentesco entre si, y el filtro solo
 * reconoceria la del modulo que tuviera importada. Las demas caerian al ultimo
 * caso —"desconocido"— y un error de negocio perfectamente previsto saldria al
 * cliente como 500 "Error interno del servidor", ocultando al usuario que el
 * fallo era suyo y ensuciando las alertas del equipo con falsos incidentes.
 *
 * TypeScript puro: sin Nest, sin Prisma, sin HTTP. El dominio no sabe que
 * existe el codigo 404; la traduccion vive en la capa de presentacion.
 */

export abstract class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
    // Sin esto, `instanceof` falla al compilar a ES5/ES2015 con clases que
    // extienden Error. Se mantiene aunque el target sea ES2023 porque es la
    // linea que hace fiable la clasificacion del filtro.
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Un value object recibio un valor que no cumple su invariante.
 *
 * Es la unica categoria compartida CONCRETA: la lanza directamente cada VO, y
 * no tiene sentido que cada modulo declare su propia variante.
 */
export class ValorInvalidoError extends DomainError {}

/**
 * Importe mal formado, fuera del rango de la columna o con un signo que su
 * contexto no admite.
 *
 * Vive aqui, y no en un modulo, porque `Dinero` tambien vive aqui: lo lanzan
 * tanto los precios de Presupuestos como los montos del ledger financiero. Es
 * la segunda categoria compartida CONCRETA, por el mismo motivo que la primera
 * —la lanza directamente un value object—.
 */
export class MontoInvalidoError extends ValorInvalidoError {}

/**
 * El recurso solicitado no existe, o el solicitante no tiene por que saber que
 * existe.
 *
 * Abstracta a proposito: cada modulo declara la suya —PacienteNoEncontradoError,
 * CitaNoEncontradaError— para que el `catch` del caso de uso pueda distinguir
 * QUE falto cuando una operacion toca varios agregados.
 *
 * Nota de seguridad: responder 404 tambien cuando el recurso existe pero no
 * corresponde al solicitante es deliberado. Un 403 confirmaria que ese id
 * existe, que es justo lo que busca quien enumera identificadores ajenos
 * (IDOR, ASVS V4.1.1).
 */
export abstract class RecursoNoEncontradoError extends DomainError {}

/**
 * La operacion choca con el estado actual del sistema: un duplicado, una
 * transicion de estado imposible, una precondicion incumplida.
 *
 * Abstracta por el mismo motivo que la anterior.
 */
export abstract class ConflictoDeEstadoError extends DomainError {}

/**
 * El solicitante esta identificado y el recurso le corresponde, pero la accion
 * concreta no le esta permitida.
 *
 * Es la tercera categoria, y se distingue de RecursoNoEncontradoError por una
 * razon de seguridad, no de estilo:
 *
 *   - RecursoNoEncontradoError (404) se usa cuando revelar la existencia del
 *     recurso ya seria una filtracion. Es el caso del IDOR: un paciente que
 *     pide la ficha de otro no debe poder distinguir "no existe" de "no es
 *     tuya", porque esa diferencia es lo que busca quien enumera ids ajenos.
 *
 *   - OperacionNoPermitidaError (403) se usa cuando el solicitante YA SABE que
 *     el recurso existe, tipicamente porque es suyo. Devolverle un 404 sobre su
 *     propio registro seria mentirle sin ganar nada: no hay informacion que
 *     proteger, y el 404 le haria creer que su perfil desaparecio.
 *
 * Abstracta: cada modulo declara la suya para que el mensaje explique QUE no se
 * permite, que es lo unico que el usuario puede accionar.
 */
export abstract class OperacionNoPermitidaError extends DomainError {}

/**
 * Una dependencia EXTERNA al sistema no esta disponible.
 *
 * Cuarta categoria, añadida al incorporar la capa de inteligencia operativa. No
 * encajaba en ninguna de las tres anteriores y forzarla habria mentido sobre lo
 * ocurrido:
 *
 *   - No es 5xx: el servidor no ha fallado ni tiene un bug. Un 500 haria que el
 *     cliente lo tratara como error interno y —mas importante— acabaria en
 *     `auditoria_logs` como ERROR_SERVIDOR, llenando un registro append-only de
 *     eventos que no son incidentes de seguridad.
 *   - No es ConflictoDeEstadoError (409): ese devuelve un mensaje generico a
 *     proposito, y aqui el mensaje es justo lo accionable — decirle al usuario
 *     que la funcion opcional no esta disponible en este despliegue.
 *
 * Se mapea a **503**, que es lo que significa: el servicio existe, no responde
 * ahora. El mensaje del dominio SI sale al cliente, igual que en
 * OperacionNoPermitidaError, y por el mismo motivo: se redacta sin
 * identificadores, sin nombres de proveedor y sin detalles de configuracion.
 *
 * Abstracta, como las demas: cada modulo declara la suya.
 */
export abstract class ServicioExternoNoDisponibleError extends DomainError {}

/**
 * Una dependencia EXTERNA respondio, pero con algo que el sistema no puede usar.
 *
 * Quinta categoria, añadida el 2026-10-07 al corregir el codigo de la salida
 * invalida del modelo de lenguaje, que hasta entonces caia al `DomainError`
 * desnudo y salia como **400**. Ese 400 mentia dos veces: le decia al cliente
 * que su peticion estaba mal cuando era impecable, y le indicaba que no
 * reintentara cuando reintentar es justo lo sensato — la siguiente llamada al
 * modelo probablemente acierte.
 *
 * Se mapea a **502 Bad Gateway**, que es literalmente lo ocurrido: el servidor
 * actuo de pasarela y la respuesta que recibio aguas arriba no era valida. Se
 * distingue del 503 de `ServicioExternoNoDisponibleError` en lo que el cliente
 * puede inferir: 503 es «no hay quien conteste», 502 es «contesto mal».
 *
 * El mensaje del dominio SI sale al cliente, con la misma regla que en 403 y
 * 503: se redacta sin repetir lo que devolvio el proveedor, porque eso puede
 * arrastrar datos de salud (ASVS V7.4.1).
 *
 * Abstracta, como las demas: cada modulo declara la suya.
 */
export abstract class RespuestaExternaInvalidaError extends DomainError {}
