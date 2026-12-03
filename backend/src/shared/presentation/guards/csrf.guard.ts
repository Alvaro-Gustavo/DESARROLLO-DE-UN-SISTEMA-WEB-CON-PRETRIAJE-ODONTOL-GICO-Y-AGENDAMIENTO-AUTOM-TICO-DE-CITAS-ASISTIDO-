import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

export const CSRF_COOKIE = 'csrf_token';
export const CSRF_HEADER = 'x-csrf-token';

const METODOS_MUTANTES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Proteccion CSRF por double submit cookie.
 *
 * Por que hace falta: el JWT viaja en una cookie HttpOnly, y el navegador la
 * adjunta automaticamente en toda peticion al dominio — incluidas las que
 * origina un sitio de terceros. Esa comodidad es justamente el vector de CSRF.
 *
 * Como funciona: el servidor emite un token aleatorio en una cookie LEGIBLE por
 * JavaScript (no HttpOnly, a proposito) y el cliente debe reenviarlo en una
 * cabecera. Un sitio atacante puede provocar que el navegador mande la cookie,
 * pero NO puede leerla para copiarla en la cabecera: se lo impide la
 * same-origin policy.
 *
 * Por que un guard propio y no `csurf`: csurf esta deprecado desde 2022 y sin
 * mantenimiento. Reimplementar el patron son 30 lineas auditables, frente a
 * una dependencia abandonada en un proyecto que se defiende ante un tribunal.
 *
 * Nota: SameSite=Strict en la cookie de sesion ya mitiga CSRF por si solo en
 * navegadores modernos. Esto es defensa en profundidad (ASVS V4.2.2), no
 * redundancia inutil: cubre clientes antiguos y flujos donde SameSite se relaje.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(contexto: ExecutionContext): boolean {
    const peticion = contexto.switchToHttp().getRequest<Request>();

    // Los metodos seguros (GET, HEAD, OPTIONS) no mutan estado.
    if (!METODOS_MUTANTES.has(peticion.method.toUpperCase())) {
      return true;
    }

    const cookies = peticion.cookies as Record<string, string> | undefined;
    const enCookie = cookies?.[CSRF_COOKIE];
    const enCabecera = peticion.headers[CSRF_HEADER];

    if (
      typeof enCookie !== 'string' ||
      typeof enCabecera !== 'string' ||
      enCookie.length === 0
    ) {
      throw new ForbiddenException('Token CSRF ausente');
    }

    if (!this.igualEnTiempoConstante(enCookie, enCabecera)) {
      throw new ForbiddenException('Token CSRF invalido');
    }

    return true;
  }

  /** Comparacion en tiempo constante: una con === filtraria el token por timing. */
  private igualEnTiempoConstante(a: string, b: string): boolean {
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) {
      return false;
    }
    return timingSafeEqual(bufA, bufB);
  }
}
