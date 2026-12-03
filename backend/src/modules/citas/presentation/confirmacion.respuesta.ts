import { ConfirmacionDePago } from '../application/use-cases/confirmar-pago-de-reserva.use-case';
import { AdelantoDeReserva } from '../domain/value-objects/adelanto-de-reserva.vo';
import { CitaRespuesta, aCitaRespuesta } from './cita.respuesta';

/**
 * Lo que devuelve la confirmacion del adelanto (RN-06, RN-07).
 *
 * LLEVA LA CITA COMPLETA y no solo un acuse, porque el cliente que confirma es
 * la pantalla de recepcion y lo siguiente que hace es repintar la ficha. Con un
 * `{ ok: true }` tendria que volver a pedir la cita para saber en que estado
 * quedo, y entre las dos peticiones el estado puede haber cambiado otra vez.
 */
export interface ConfirmacionRespuesta {
  readonly cita: CitaRespuesta;

  /**
   * El adelanto exigido por RN-06, como cadena decimal POSITIVA.
   *
   * Positiva aunque en el ledger se asiente negativo: el signo es una convencion
   * contable interna —saldo positivo es deuda— y exponerla obligaria a la
   * interfaz a saberla para mostrar «Bs 45.00» sin un menos delante. Lo que la
   * pantalla necesita es el importe cobrado, no su efecto sobre el saldo.
   */
  readonly adelanto: string;

  /** El precio del que sale, para que la pantalla pueda justificar el 30%. */
  readonly precioBase: string;

  /** El porcentaje aplicado. Va explicito para que la UI no lo cablee. */
  readonly porcentajeAplicado: number;

  /**
   * Asiento generado, o `null`.
   *
   * `null` tiene dos causas distintas y el cliente no necesita distinguirlas: un
   * tratamiento de precio cero (no hubo nada que asentar) o una repeticion cuyo
   * asiento original no se pudo localizar. En ambos casos lo accionable es lo
   * mismo: el estado de la cita, que si viaja.
   */
  readonly transaccionId: string | null;

  /**
   * `true` si esta peticion NO ejecuto nada porque la clave ya se habia usado.
   *
   * SE DICE EN VEZ DE DISIMULARSE. La respuesta es la misma que la del primer
   * intento —eso es lo que RN-07 promete— pero ocultar que fue una repeticion
   * impediria a la pantalla distinguir «acabo de cobrar» de «esto ya estaba
   * cobrado», y son dos mensajes distintos para recepcion. El codigo HTTP no
   * puede expresarlo: los dos casos son 200.
   */
  readonly repetida: boolean;
}

export const aConfirmacionRespuesta = (
  confirmacion: ConfirmacionDePago,
): ConfirmacionRespuesta => ({
  cita: aCitaRespuesta(confirmacion.cita),
  adelanto: confirmacion.adelanto.importe.aCadenaDecimal(),
  precioBase: confirmacion.adelanto.precioBase.aCadenaDecimal(),
  // Del VO, no un 30 escrito aqui: una copia del porcentaje es una copia que
  // se queda atras el dia que RN-06 cambie.
  porcentajeAplicado: AdelantoDeReserva.PORCENTAJE,
  transaccionId: confirmacion.resultado.transaccionId,
  repetida: confirmacion.resultado.repetida,
});
