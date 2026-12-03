import type { Request } from 'express';

import type { ContextoDeAcceso } from '../domain/ports/sesion.repository.port';

/** Lo que cabe en `sesiones.navegador`. */
const LONGITUD_MAXIMA_NAVEGADOR = 300;

/**
 * IP y navegador de quien abre la sesion.
 *
 * `req.ip` YA RESUELVE `X-Forwarded-For` porque `configurarAplicacion` fija
 * `trust proxy`: detras del proxy de Next (y de Caddy en produccion) la IP del
 * socket es la del proxy, no la del paciente. Sin esa opcion, todas las
 * sesiones aparecerian abiertas desde 127.0.0.1.
 */
export function contextoDeAcceso(peticion: Request): ContextoDeAcceso {
  const navegador = peticion.get('user-agent');

  return {
    ip: peticion.ip ?? null,
    navegador:
      navegador === undefined || navegador.length === 0
        ? null
        : navegador.slice(0, LONGITUD_MAXIMA_NAVEGADOR),
  };
}
