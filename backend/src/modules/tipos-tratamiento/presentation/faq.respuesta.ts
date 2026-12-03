import type { RespuestaFaq } from '../application/use-cases/responder-faq-tratamientos.use-case';
import {
  TipoTratamientoRespuesta,
  aTipoTratamientoRespuesta,
} from './tipo-tratamiento.respuesta';

/**
 * Forma con la que la FAQ de tratamientos sale por HTTP.
 *
 * Los tratamientos se serializan con `aTipoTratamientoRespuesta`, EL MISMO
 * mapeador que usa el listado del catalogo. No es ahorro de codigo: es la
 * garantia de que el precio que devuelve la FAQ es byte a byte el que devuelve
 * `GET /tipos-tratamiento`. Si esta respuesta tuviera su propio mapeador,
 * podrian divergir — y divergir aqui significa que el asistente cita un importe
 * distinto del que el sistema cobra.
 */
export interface FaqRespuesta {
  /** False si el catalogo de ese odontologo no cubre la pregunta. */
  readonly hayRespuesta: boolean;
  /**
   * Orientacion en prosa. GARANTIZADO SIN CIFRAS: el contrato del modelo rechaza
   * cualquier digito. Los importes estan en `tratamientos`, y vienen de la base.
   */
  readonly respuesta: string;
  /**
   * Los tratamientos reales del catalogo que responden la pregunta.
   *
   * El modelo eligio CUALES; no escribio ninguno de estos valores. El precio y la
   * duracion salieron de `tipos_tratamiento`.
   */
  readonly tratamientos: readonly TipoTratamientoRespuesta[];
  readonly doctorId: string;
  /**
   * Siempre `true`. Se declara en la respuesta, igual que `esOrientativo` en
   * triaje y `requiereConfirmacion` en la documentacion asistida, porque quien
   * construye la pantalla tiene que poder decir al usuario que esto es
   * informacion del catalogo y no una oferta cerrada ni un consejo clinico.
   */
  readonly esInformativo: true;
  /** Procedencia: sin esto, dos versiones del modelo se mezclan al evaluar. */
  readonly modelo: string;
  readonly versionPrompt: string;
  /** Cuantas lineas del catalogo se le pasaron al modelo. */
  readonly tratamientosEnContexto: number;
  /** Recuentos de PII retirada de la pregunta. Nunca los valores. */
  readonly redacciones: Readonly<Record<string, number>>;
}

export const aFaqRespuesta = (resultado: RespuestaFaq): FaqRespuesta => ({
  hayRespuesta: resultado.hayRespuesta,
  respuesta: resultado.respuesta,
  tratamientos: resultado.tratamientos.map(aTipoTratamientoRespuesta),
  doctorId: resultado.doctorId,
  esInformativo: true,
  modelo: resultado.modelo,
  versionPrompt: resultado.versionPrompt,
  tratamientosEnContexto: resultado.tratamientosEnContexto,
  redacciones: resultado.redacciones,
});
