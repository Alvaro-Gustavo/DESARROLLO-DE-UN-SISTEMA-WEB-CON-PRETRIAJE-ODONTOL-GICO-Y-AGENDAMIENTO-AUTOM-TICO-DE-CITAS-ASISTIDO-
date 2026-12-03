import { ExecutionContext, createParamDecorator } from '@nestjs/common';
import type { Request } from 'express';

/**
 * Nombre de la cabecera. Es la convencion de la industria —Stripe, PayPal y el
 * borrador del IETF usan exactamente este nombre— y conviene no inventar otra:
 * un cliente generado a partir de la API reconocera el patron.
 */
export const CABECERA_IDEMPOTENCIA = 'idempotency-key';

/**
 * Extrae la clave de idempotencia de la cabecera de la peticion.
 *
 * POR QUE EN UNA CABECERA Y NO EN EL CUERPO. La clave no describe el negocio
 * —no dice nada sobre el pago, la cita ni el paciente—: describe el INTENTO de
 * entrega. Es metadato de transporte, igual que el `traceId`, y meterlo en el
 * DTO lo mezclaria con los datos que si son del dominio. Ademas permite que el
 * cuerpo siga siendo, aqui, literalmente vacio: la confirmacion no necesita que
 * el cliente declare nada, porque el importe lo calcula el servidor.
 *
 * NO VALIDA NADA, y la ausencia es deliberada. Devuelve el valor crudo —incluido
 * `undefined` si falta la cabecera— y la validacion la hace
 * `ClaveIdempotencia.crear` en el dominio. Dos razones: la regla sobre que es una
 * clave valida es de negocio, no de transporte; y asi el error que recibe el
 * cliente es el mismo tanto si la clave llego malformada como si llego vacia,
 * producido en un unico sitio.
 *
 * `express` admite cabeceras repetidas y entonces `req.headers[x]` es un array.
 * Se toma la primera: un cliente que envia dos claves distintas para un mismo
 * intento esta mal programado, y elegir la primera es determinista. Pasar el
 * array entero al dominio solo moveria el problema.
 */
export const ClaveDeIdempotencia = createParamDecorator(
  (_datos: unknown, contexto: ExecutionContext): unknown => {
    const peticion = contexto.switchToHttp().getRequest<Request>();
    const valor = peticion.headers[CABECERA_IDEMPOTENCIA];

    return Array.isArray(valor) ? valor[0] : valor;
  },
);
