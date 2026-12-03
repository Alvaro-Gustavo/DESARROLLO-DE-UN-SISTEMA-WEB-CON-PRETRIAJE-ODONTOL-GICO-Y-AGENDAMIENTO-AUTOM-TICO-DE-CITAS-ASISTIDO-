import { ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthGuard } from '@nestjs/passport';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { CookieOptions, Request, Response } from 'express';

/** Cookie de un solo uso con el `state` del viaje de ida a Google. */
export const COOKIE_ESTADO_OAUTH = 'duodent_oauth_state';
const RUTA_ESTADO = '/auth/google';
const VIDA_ESTADO_MS = 10 * 60_000;

/** Motivo por el que el viaje a Google no termino en sesion. Va en `?error=`. */
export type FalloGoogle =
  | 'no-configurado'
  | 'estado'
  | 'cancelado'
  | 'proveedor';

export interface PeticionGoogle extends Request {
  falloGoogle?: FalloGoogle;
}

/** ¿Estan las tres variables? Sin ellas no hay estrategia registrada. */
export const googleConfigurado = (config: ConfigService): boolean =>
  ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_CALLBACK_URL'].every(
    (clave) => (config.get<string>(clave)?.trim() ?? '').length > 0,
  );

/**
 * La cookie del `state`.
 *
 * `SameSite=Lax` Y NO `Strict` COMO LA SESION, y es obligado: la vuelta llega
 * como navegacion desde accounts.google.com, y el navegador no adjunta una
 * cookie Strict a una navegacion iniciada en otro sitio. Con Strict, toda vuelta
 * de Google fallaria la comprobacion. Lax si viaja en un GET de nivel superior,
 * que es exactamente lo que es la vuelta. Path acotado a `/auth/google`.
 */
const opcionesEstado = (config: ConfigService): CookieOptions => ({
  httpOnly: true,
  secure: config.get<string>('NODE_ENV') === 'production',
  sameSite: 'lax',
  path: RUTA_ESTADO,
});

/**
 * `GET /auth/google`: genera el `state`, lo guarda en la cookie y deja que
 * passport redirija a Google con el.
 *
 * EL `state` ES LA DEFENSA CONTRA EL CSRF DE INICIO DE SESION: sin el, un
 * atacante podria hacer que la victima completara la vuelta con un `code` de la
 * cuenta DEL ATACANTE y quedara dentro de ella sin saberlo (y lo que reservara
 * o pagara, lo haria a nombre ajeno). passport-oauth2 sin almacen de sesion NO
 * comprueba el `state`: lo hace `GoogleCallbackGuard`.
 */
@Injectable()
export class GoogleInicioGuard extends AuthGuard('google') {
  constructor(private readonly config: ConfigService) {
    super();
  }

  override async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const peticion = contexto.switchToHttp().getRequest<PeticionGoogle>();

    if (!googleConfigurado(this.config)) {
      peticion.falloGoogle = 'no-configurado';
      return true;
    }

    return (await super.canActivate(contexto)) as boolean;
  }

  override getAuthenticateOptions(contexto: ExecutionContext) {
    const respuesta = contexto.switchToHttp().getResponse<Response>();
    const estado = randomBytes(32).toString('hex');

    respuesta.cookie(COOKIE_ESTADO_OAUTH, estado, {
      ...opcionesEstado(this.config),
      maxAge: VIDA_ESTADO_MS,
    });

    return {
      session: false,
      state: estado,
      // Deja elegir cuenta aunque haya una sola abierta: en un ordenador
      // compartido de la clinica, entrar con la cuenta de otro es el error tipico.
      prompt: 'select_account',
    };
  }
}

/**
 * `GET /auth/google/callback`: comprueba el `state` y, si coincide, deja que
 * passport canjee el `code` y rellene `request.user` con la identidad.
 *
 * NUNCA LANZA: cualquier fallo se anota en `falloGoogle` y el controlador
 * devuelve al usuario a `/login?error=...`. Es una navegacion del navegador, no
 * una llamada de la API: un JSON de error seria una pagina en blanco.
 */
@Injectable()
export class GoogleCallbackGuard extends AuthGuard('google') {
  constructor(private readonly config: ConfigService) {
    super();
  }

  override async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const peticion = contexto.switchToHttp().getRequest<PeticionGoogle>();
    const respuesta = contexto.switchToHttp().getResponse<Response>();

    if (!googleConfigurado(this.config)) {
      peticion.falloGoogle = 'no-configurado';
      return true;
    }

    // El `state` es de UN solo uso: se borra la cookie pase lo que pase.
    const cookies = peticion.cookies as Record<string, string> | undefined;
    const esperado = cookies?.[COOKIE_ESTADO_OAUTH] ?? '';
    respuesta.clearCookie(COOKIE_ESTADO_OAUTH, opcionesEstado(this.config));

    if (typeof peticion.query.error === 'string') {
      // El usuario pulso «Cancelar» en Google (error=access_denied).
      peticion.falloGoogle = 'cancelado';
      return true;
    }

    const recibido =
      typeof peticion.query.state === 'string' ? peticion.query.state : '';

    if (!estadosIguales(esperado, recibido)) {
      peticion.falloGoogle = 'estado';
      return true;
    }

    try {
      return (await super.canActivate(contexto)) as boolean;
    } catch {
      // Canje fallido: code caducado o reutilizado, secreto incorrecto...
      peticion.falloGoogle = 'proveedor';
      return true;
    }
  }

  override getAuthenticateOptions() {
    return { session: false };
  }
}

/** Comparacion en tiempo constante; vacio nunca coincide. */
function estadosIguales(a: string, b: string): boolean {
  if (a.length === 0 || a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
