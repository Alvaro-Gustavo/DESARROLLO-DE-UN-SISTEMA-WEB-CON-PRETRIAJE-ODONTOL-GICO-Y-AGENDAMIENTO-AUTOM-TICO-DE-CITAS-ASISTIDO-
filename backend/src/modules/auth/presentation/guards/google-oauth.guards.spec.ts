import { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import {
  COOKIE_ESTADO_OAUTH,
  GoogleCallbackGuard,
  GoogleInicioGuard,
  PeticionGoogle,
} from './google-oauth.guards';

/*
  QUE SE PRUEBA: la defensa contra el CSRF de inicio de sesion. passport-oauth2
  sin almacen de sesion NO comprueba el `state`; lo hace el guard de la vuelta.
  Ninguna de estas rutas llega a passport: se cortan antes.
*/

const config = (conGoogle: boolean) =>
  ({
    get: (clave: string) =>
      conGoogle && clave.startsWith('GOOGLE_') ? 'valor' : undefined,
  }) as unknown as ConfigService;

function contexto(peticion: Partial<PeticionGoogle>) {
  const respuesta = { clearCookie: jest.fn(), cookie: jest.fn() };
  const req = { query: {}, cookies: {}, ...peticion } as PeticionGoogle;
  const ctx = {
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => respuesta }),
  } as unknown as ExecutionContext;
  return { ctx, req, respuesta };
}

describe('GoogleCallbackGuard — el state', () => {
  it('sin Google configurado: no-configurado', async () => {
    const { ctx, req } = contexto({});

    await expect(new GoogleCallbackGuard(config(false)).canActivate(ctx)).resolves.toBe(true);
    expect(req.falloGoogle).toBe('no-configurado');
  });

  it('sin cookie de state: rechazo por estado (y la cookie se borra igual)', async () => {
    const { ctx, req, respuesta } = contexto({
      query: { code: 'c', state: 'a'.repeat(64) },
    });

    await new GoogleCallbackGuard(config(true)).canActivate(ctx);

    expect(req.falloGoogle).toBe('estado');
    expect(respuesta.clearCookie).toHaveBeenCalledWith(
      COOKIE_ESTADO_OAUTH,
      expect.objectContaining({ path: '/auth/google' }),
    );
  });

  it('state distinto del de la cookie: rechazo por estado', async () => {
    const { ctx, req } = contexto({
      query: { code: 'c', state: 'b'.repeat(64) },
      cookies: { [COOKIE_ESTADO_OAUTH]: 'a'.repeat(64) },
    });

    await new GoogleCallbackGuard(config(true)).canActivate(ctx);

    expect(req.falloGoogle).toBe('estado');
  });

  it('el usuario cancelo en Google (error=access_denied): cancelado', async () => {
    const { ctx, req } = contexto({
      query: { error: 'access_denied' },
      cookies: { [COOKIE_ESTADO_OAUTH]: 'a'.repeat(64) },
    });

    await new GoogleCallbackGuard(config(true)).canActivate(ctx);

    expect(req.falloGoogle).toBe('cancelado');
  });
});

describe('GoogleInicioGuard', () => {
  it('sin Google configurado no intenta redirigir: no-configurado', async () => {
    const { ctx, req } = contexto({});

    await expect(new GoogleInicioGuard(config(false)).canActivate(ctx)).resolves.toBe(true);
    expect(req.falloGoogle).toBe('no-configurado');
  });

  it('el state es aleatorio, va a Google y a una cookie Lax HttpOnly de vida corta', () => {
    const { ctx, respuesta } = contexto({});
    const guard = new GoogleInicioGuard(config(true));

    const opciones = guard.getAuthenticateOptions(ctx);
    const otra = guard.getAuthenticateOptions(ctx);

    expect(opciones.state).toMatch(/^[0-9a-f]{64}$/u);
    expect(otra.state).not.toBe(opciones.state);
    expect(opciones.session).toBe(false);
    expect(respuesta.cookie).toHaveBeenCalledWith(
      COOKIE_ESTADO_OAUTH,
      opciones.state,
      expect.objectContaining({
        httpOnly: true,
        sameSite: 'lax',
        path: '/auth/google',
        maxAge: 600_000,
      }),
    );
  });
});
