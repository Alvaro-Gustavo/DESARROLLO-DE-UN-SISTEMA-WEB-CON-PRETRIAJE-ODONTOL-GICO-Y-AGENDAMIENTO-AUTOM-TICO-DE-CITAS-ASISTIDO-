import type { PropuestaDocumentacion } from '../application/use-cases/extraer-documentacion-clinica.use-case';
import type { FichaConPiezas } from '../domain/ports/ficha-clinica.repository.port';
import { EstadoPieza } from '../domain/value-objects/estado-pieza.vo';
import {
  FichaClinicaRespuesta,
  OdontogramaPiezaRespuesta,
  aFichaClinicaRespuesta,
  aPiezaRespuesta,
} from './ficha-clinica.respuesta';

/**
 * Formas con las que la documentacion asistida sale por HTTP.
 *
 * Igual que en `ficha-clinica.respuesta.ts`, las entidades y los value objects no
 * se serializan directamente: `NumeroPieza` saldria como `{ valor }` y cualquier
 * campo que se anadiera manana apareceria en la respuesta sin que nadie lo
 * decidiera.
 */

/**
 * Lo que devuelve `/transcribir`: el texto y nada mas.
 *
 * Sin modelo, sin version de prompt y sin identificador. Los dos primeros se
 * devuelven en la extraccion porque acompanan a una propuesta que puede acabar
 * firmada; esto es un borrador que va a un `<textarea>` y que el doctor reescribe
 * a su gusto, asi que no hay procedencia que conservar.
 */
export interface TranscripcionRespuesta {
  readonly texto: string;
}

export interface HallazgoPropuestoRespuesta {
  readonly numeroPieza: number;
  readonly cuadrante: number;
  readonly estado: EstadoPieza;
  readonly observacion: string | null;
}

/**
 * La propuesta del modelo. NO ES UN RECURSO: no tiene `id` porque no se guardo
 * en ninguna parte, y no hay forma de volver a pedirla. Ese hueco donde estaria
 * el identificador es la regla de oro del dominio hecha visible en la API.
 */
export interface PropuestaDocumentacionRespuesta {
  readonly hallazgos: readonly HallazgoPropuestoRespuesta[];
  readonly notas: string;
  /** Piezas que el modelo propuso y el dominio rechazo por no existir en FDI. */
  readonly piezasDescartadas: readonly number[];
  /**
   * Siempre `false`. Lo declara la respuesta —en vez de darse por supuesto—
   * porque el cliente que consume esto esta construyendo una pantalla de
   * revision, y la afirmacion de que todavia no hay nada escrito es justo lo que
   * esa pantalla tiene que comunicar. Es el mismo criterio que `esOrientativo` en
   * la respuesta de triaje.
   */
  readonly requiereConfirmacion: true;
  /** Procedencia del resultado: sin esto, dos versiones del modelo se mezclan. */
  readonly modelo: string;
  readonly versionPrompt: string;
  /**
   * Cuantos datos identificables se retiraron del dictado antes de enviarlo, por
   * categoria. RECUENTOS, NUNCA VALORES: devolver lo redactado anularia el
   * proposito de haberlo redactado.
   */
  readonly redacciones: Readonly<Record<string, number>>;
}

/** La ficha sucesora ya escrita, con las anotaciones que se guardaron con ella. */
export interface DocumentacionConfirmadaRespuesta {
  readonly ficha: FichaClinicaRespuesta;
  readonly piezas: readonly OdontogramaPiezaRespuesta[];
}

export const aPropuestaRespuesta = (
  propuesta: PropuestaDocumentacion,
): PropuestaDocumentacionRespuesta => ({
  hallazgos: propuesta.hallazgos.map((hallazgo) => ({
    numeroPieza: hallazgo.numeroPieza.valor,
    // Derivado en el servidor para que la interfaz no replique la notacion FDI,
    // igual que en la respuesta del odontograma.
    cuadrante: hallazgo.numeroPieza.cuadrante(),
    estado: hallazgo.estado,
    observacion: hallazgo.observacion,
  })),
  notas: propuesta.notas,
  piezasDescartadas: propuesta.piezasDescartadas,
  requiereConfirmacion: true,
  modelo: propuesta.modelo,
  versionPrompt: propuesta.versionPrompt,
  redacciones: propuesta.redacciones,
});

export const aDocumentacionConfirmadaRespuesta = (
  resultado: FichaConPiezas,
): DocumentacionConfirmadaRespuesta => ({
  ficha: aFichaClinicaRespuesta(resultado.ficha),
  piezas: resultado.piezas.map(aPiezaRespuesta),
});
