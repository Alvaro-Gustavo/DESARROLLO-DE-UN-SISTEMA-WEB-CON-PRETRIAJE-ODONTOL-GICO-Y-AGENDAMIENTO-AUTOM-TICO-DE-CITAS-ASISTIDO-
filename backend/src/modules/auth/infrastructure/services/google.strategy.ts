import { PassportStrategy } from '@nestjs/passport';
import { Profile, Strategy } from 'passport-google-oauth20';

import type { IdentidadFederada } from '../../domain/ports/verificador-identidad-federada.port';

export interface ConfiguracionGoogle {
  readonly clienteId: string;
  readonly secreto: string;
  readonly urlDeRetorno: string;
}

/**
 * Estrategia OAuth 2.0 de Google (flujo de codigo de autorizacion).
 *
 *   1. `GET /auth/google` redirige a Google con `client_id`, `scope` y `state`.
 *   2. Google devuelve a `GOOGLE_CALLBACK_URL` con `?code=...&state=...`.
 *   3. passport canjea el `code` por los tokens EN EL SERVIDOR, con el
 *      `client_secret`: el navegador nunca ve un token de Google.
 *   4. `validate` recibe el perfil y lo reduce a `IdentidadFederada`.
 *
 * SOLO `openid email profile`: lo minimo para saber quien es. No se piden
 * permisos sobre su Drive ni su calendario, y los tokens de Google que
 * devuelve el canje se DESCARTAN aqui: Duodent no actua en nombre del usuario
 * en Google, solo usa la identidad para emitir su PROPIA sesion.
 *
 * NO SE INSTANCIA SIN CONFIGURACION: el modulo solo la crea si existen las tres
 * variables (ver AuthModule). `passport-oauth2` lanza al construirse sin
 * `clientID`, y eso tumbaria el arranque de quien no usa Google.
 */
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor(config: ConfiguracionGoogle) {
    super({
      clientID: config.clienteId,
      clientSecret: config.secreto,
      callbackURL: config.urlDeRetorno,
      scope: ['openid', 'email', 'profile'],
    });
  }

  validate(
    _accessToken: string,
    _refreshToken: string,
    perfil: Profile,
  ): IdentidadFederada {
    const correo = perfil.emails?.[0]?.value ?? '';
    const json = perfil._json as { email_verified?: unknown };

    return {
      subject: perfil.id,
      email: correo,
      // `=== true`: un campo ausente NO es una verificacion (falla cerrado).
      emailVerificado: json.email_verified === true,
      nombre: perfil.displayName?.trim() || null,
    };
  }
}
