import { api } from '@/lib/http/cliente';
import type { ConfirmacionDePagoRespuesta } from '@/types/api';

/**
 * Confirmacion del adelanto del 30% en el mostrador (RN-06, RN-07).
 *
 * ARCHIVO PROPIO Y NO UNA FUNCION MAS EN `recepcion.ts`, por una razon que no es
 * de orden: aqui vive la generacion de la clave de idempotencia, que es la pieza
 * delicada de todo el flujo. En `recepcion.ts` —que ya reune citas, pacientes,
 * doctores y catalogo— quedaria como la decimoquinta funcion de una lista, y lo
 * que hay que leer antes de usarla es precisamente el comentario de abajo.
 */

/**
 * La cabecera que el backend exige, con la grafia de su decorador.
 *
 * El nombre viaja en una constante para que no se escriba dos veces: HTTP trata
 * las cabeceras sin distinguir mayusculas, asi que un `idempotency-key` escrito
 * a mano en otro sitio funcionaria igual y nadie notaria la divergencia hasta
 * que alguien cambiara una de las dos.
 */
export const CABECERA_IDEMPOTENCIA = 'Idempotency-Key';

/**
 * Una clave nueva para UN intento de cobro.
 *
 * SE LLAMA UNA VEZ POR INTENCION DEL USUARIO, NO UNA VEZ POR PETICION, y esa
 * distincion es la que hace que RN-07 sirva de algo. Generarla dentro de
 * `confirmarPagoDeReserva` —justo antes de enviar, que es lo que parece natural—
 * produciria una clave distinta en cada envio, y entonces:
 *
 *   - El doble clic de recepcion serian dos claves, o sea dos intentos
 *     legitimos. El segundo encontraria la cita ya AGENDADA y respondería 409:
 *     un error donde el usuario solo hizo lo que todo el mundo hace con un boton
 *     que tarda.
 *   - El reintento tras un timeout de red —el caso grave, porque el primer envio
 *     pudo haber llegado y cobrado— seria indistinguible de un cobro nuevo.
 *
 * Con una clave estable por intencion, el segundo envio es una REPETICION: el
 * backend devuelve el resultado del primero, `repetida: true`, y no escribe nada
 * en un ledger que no admite correcciones. Por eso la clave se crea donde empieza
 * la intencion —al abrir el dialogo de confirmacion— y se conserva mientras ese
 * dialogo siga abierto.
 *
 * EL RESPALDO SIN `randomUUID` NO ES PARANOIA. `crypto.randomUUID` solo existe en
 * contexto seguro: en `localhost` esta, pero recepcion abriendo la aplicacion por
 * la IP de la red del consultorio (`http://192.168.x.x:3000`) la tendria
 * `undefined`, y el cobro fallaria con un TypeError antes de salir del navegador.
 * `crypto.getRandomValues` si esta disponible sin contexto seguro, y con 122 bits
 * aleatorios la colision no es un riesgo real. El formato resultante es un UUID
 * v4 valido, que el value object del dominio acepta
 * (8–120 caracteres de `[A-Za-z0-9:_-]`).
 */
export function nuevaClaveDeIdempotencia(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  // Version 4 y variante RFC 4122, igual que `randomUUID`.
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

/**
 * Da por verificado el adelanto de una reserva: RESERVADA -> AGENDADA.
 *
 * SIN CUERPO, y es el contrato del endpoint, no un olvido: el importe lo calcula
 * el servidor desde el precio del tratamiento. Si el 30% viajara desde aqui,
 * confirmar una cita de 1.500 Bs declarando 1 Bs de adelanto seria una peticion
 * bien formada, y el ledger —inmutable— lo registraria como correcto para
 * siempre.
 *
 * LA CLAVE SE RECIBE, NO SE CREA. Ver `nuevaClaveDeIdempotencia`: que esta
 * funcion no tenga valor por omision es intencionado, porque un valor por omision
 * haria que el uso descuidado —el que genera una clave por envio— fuera tambien
 * el mas corto de escribir.
 */
export const confirmarPagoDeReserva = (
  citaId: string,
  claveIdempotencia: string,
): Promise<ConfirmacionDePagoRespuesta> =>
  api.patch<ConfirmacionDePagoRespuesta>(
    `/citas/${citaId}/confirmacion-de-pago`,
    undefined,
    { [CABECERA_IDEMPOTENCIA]: claveIdempotencia },
  );

/**
 * El paciente avisa a recepcion de que ya pago el adelanto de SU reserva.
 * No confirma nada: la reserva sigue pendiente hasta que recepcion verifique
 * el pago. Solo aparece en la campanita de recepcion.
 */
export const avisarPagoDeReserva = (citaId: string): Promise<void> =>
  api.post<void>(`/citas/${citaId}/aviso-de-pago`);
