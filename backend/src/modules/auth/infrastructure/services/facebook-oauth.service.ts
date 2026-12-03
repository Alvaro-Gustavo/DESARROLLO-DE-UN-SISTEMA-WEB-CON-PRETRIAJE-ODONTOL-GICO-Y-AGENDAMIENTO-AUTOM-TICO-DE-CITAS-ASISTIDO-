import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';

@Injectable()
export class FacebookOAuthService {
  constructor(private readonly config: ConfigService) {}

  private configuracion() {
    const appId = this.config.get<string>('FACEBOOK_CLIENT_ID')?.trim();
    const secreto = this.config.get<string>('FACEBOOK_CLIENT_SECRET')?.trim();
    const retorno = this.config.get<string>('FACEBOOK_CALLBACK_URL')?.trim();
    if (!appId || !secreto || !retorno) return null;

    const version =
      this.config.get<string>('FACEBOOK_GRAPH_VERSION')?.trim() || 'v27.0';
    return { appId, secreto, retorno, version };
  }

  get habilitado(): boolean {
    return this.configuracion() !== null;
  }

  urlDeInicio(estado: string): URL | null {
    const config = this.configuracion();
    if (!config) return null;
    const url = new URL(
      `https://www.facebook.com/${config.version}/dialog/oauth`,
    );
    url.search = new URLSearchParams({
      client_id: config.appId,
      redirect_uri: config.retorno,
      response_type: 'code',
      state: estado,
    }).toString();
    return url;
  }

  async resolverIdentidad(codigo: string): Promise<string> {
    const config = this.configuracion();
    if (!config) throw new Error('Facebook Login desactivado');

    const tokenUrl = new URL(
      `https://graph.facebook.com/${config.version}/oauth/access_token`,
    );
    tokenUrl.search = new URLSearchParams({
      client_id: config.appId,
      client_secret: config.secreto,
      redirect_uri: config.retorno,
      code: codigo,
    }).toString();
    const canje = await fetch(tokenUrl, {
      signal: AbortSignal.timeout(8_000),
      redirect: 'error',
    });
    if (!canje.ok) throw new Error('Facebook rechazó el código OAuth');
    const { access_token: token } = (await canje.json()) as {
      access_token?: unknown;
    };
    if (typeof token !== 'string' || !token)
      throw new Error('Token de Facebook ausente');

    const perfilUrl = new URL(
      `https://graph.facebook.com/${config.version}/me`,
    );
    perfilUrl.searchParams.set('fields', 'id');
    perfilUrl.searchParams.set(
      'appsecret_proof',
      createHmac('sha256', config.secreto).update(token).digest('hex'),
    );
    const perfil = await fetch(perfilUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8_000),
      redirect: 'error',
    });
    if (!perfil.ok)
      throw new Error('Facebook rechazó la consulta de identidad');
    const { id } = (await perfil.json()) as { id?: unknown };
    if (typeof id !== 'string' || !/^\d{1,64}$/.test(id)) {
      throw new Error('Identificador de Facebook inválido');
    }
    return `${config.appId}:${id}`;
  }

  perteneceAEstaAplicacion(identidad: string): boolean {
    const config = this.configuracion();
    return config !== null && identidad.startsWith(`${config.appId}:`);
  }
}
