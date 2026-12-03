import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import {
  TOKEN_SERVICE,
  TokenServicePort,
} from '../../domain/ports/token-service.port';
import { COOKIE_SESION } from '../cookies';
import { ES_PUBLICO } from '../decorators/publico.decorator';
import type { PeticionAutenticada } from '../peticion-autenticada';

/**
 * Exige un access token valido y adjunta la identidad a la peticion.
 *
 * Registrado como guard GLOBAL en AppModule: todo endpoint nace protegido y
 * solo se exime con @Publico(). Ver la justificacion del opt-out en ese
 * decorador.
 *
 * De donde lee el token, en este orden:
 *
 *   1. La cookie HttpOnly duodent_session, que es el canal principal. El
 *      navegador la adjunta sola y JavaScript no puede leerla, asi que un XSS
 *      no se la lleva.
 *   2. La cabecera Authorization: Bearer, para clientes que no son navegadores
 *      —la app movil, un script de integracion, las pruebas— y que reciben el
 *      accessToken en el cuerpo del login.
 *
 * La via de cookie es la unica que necesita proteccion CSRF, y la tiene: el
 * CsrfGuard cubre todos los metodos mutantes. Un cliente que use Bearer no es
 * vulnerable a CSRF, porque el navegador no adjunta esa cabecera sola.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_SERVICE)
    private readonly tokens: TokenServicePort,
  ) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    // getAllAndOverride: el decorador puede estar en el metodo o en la clase,
    // y el del metodo manda.
    const esPublico = this.reflector.getAllAndOverride<boolean>(ES_PUBLICO, [
      contexto.getHandler(),
      contexto.getClass(),
    ]);

    if (esPublico === true) {
      return true;
    }

    const peticion = contexto.switchToHttp().getRequest<PeticionAutenticada>();
    const token = this.extraerToken(peticion);

    if (token === undefined) {
      throw new UnauthorizedException('No autenticado');
    }

    try {
      const payload = await this.tokens.verificarAccessToken(token);
      if (!(await this.tokens.sesionVigente(payload))) {
        throw new UnauthorizedException();
      }

      peticion.usuario = {
        id: payload.sub,
        rol: payload.rol,
        sesionId: payload.sid,
        expiraEn: payload.exp,
      };
      return true;
    } catch {
      // Firma invalida, token caducado o payload con forma inesperada. No se
      // distingue cual: el cliente legitimo reacciona igual en los tres casos
      // —renovar o volver a autenticarse— y distinguirlos ayuda a quien sondea.
      throw new UnauthorizedException('Sesion invalida o expirada');
    }
  }

  private extraerToken(peticion: PeticionAutenticada): string | undefined {
    const cookies = peticion.cookies as Record<string, string> | undefined;
    const enCookie = cookies?.[COOKIE_SESION];

    if (typeof enCookie === 'string' && enCookie.length > 0) {
      return enCookie;
    }

    const cabecera = peticion.headers.authorization;
    if (typeof cabecera !== 'string') {
      return undefined;
    }

    const [esquema, valor] = cabecera.split(' ');
    return esquema?.toLowerCase() === 'bearer' && valor ? valor : undefined;
  }
}
