import {
  BadRequestException,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';

import {
  TRANSPORTE_DE_CORREO,
  TransporteDeCorreoPort,
} from '../../../notificaciones/domain/ports/transporte-de-correo.port';

export const VIDA_REGISTRO_SEGUNDOS = 15 * 60;
const AUDIENCIA_CODIGO = 'duodent-codigo-registro';
const AUDIENCIA_FACEBOOK = 'duodent-registro-facebook';

interface DesafioDeRegistro {
  email: string;
  identidadFacebook?: string;
  nonce: string;
  mac: string;
}

@Injectable()
export class VerificacionDeRegistro {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @Optional()
    @Inject(TRANSPORTE_DE_CORREO)
    private readonly correo?: TransporteDeCorreoPort,
  ) {}

  get habilitada(): boolean {
    return this.correo?.configurado === true;
  }

  async enviarCodigo(
    email: string,
    identidadFacebook?: string,
  ): Promise<string> {
    if (!this.correo?.configurado) {
      throw new ServiceUnavailableException(
        'El registro por correo no está disponible en este momento.',
      );
    }
    const codigo = randomInt(10_000_000_000).toString().padStart(10, '0');
    const nonce = randomBytes(24).toString('hex');
    const token = await this.jwt.signAsync(
      {
        email,
        identidadFacebook,
        nonce,
        mac: this.firmarCodigo(nonce, codigo).toString('hex'),
      },
      { audience: AUDIENCIA_CODIGO, expiresIn: VIDA_REGISTRO_SEGUNDOS },
    );
    try {
      await this.correo.enviar({
        para: email,
        asunto: 'Confirma tu correo para crear tu cuenta Duodent',
        texto: `Tu código es ${codigo}. Vence en 15 minutos.`,
        html: `<p>Tu código es <strong>${codigo}</strong>. Vence en 15 minutos.</p>`,
        adjuntos: [],
      });
    } catch {
      throw new ServiceUnavailableException(
        'No pudimos enviar el código. Inténtalo de nuevo.',
      );
    }
    return token;
  }

  verificarCodigo(
    token: string,
    codigo: string,
  ): { email: string; identidadFacebook?: string } {
    try {
      const desafio = this.jwt.verify<DesafioDeRegistro>(token, {
        audience: AUDIENCIA_CODIGO,
      });
      if (
        timingSafeEqual(
          Buffer.from(desafio.mac, 'hex'),
          this.firmarCodigo(desafio.nonce, codigo),
        )
      ) {
        return {
          email: desafio.email,
          identidadFacebook: desafio.identidadFacebook,
        };
      }
    } catch {
      // Token ausente, vencido o inválido recibe el mismo mensaje que un código incorrecto.
    }
    throw new BadRequestException(
      'El código es incorrecto o venció. Revisa el código o solicita otro.',
    );
  }

  firmarAltaFacebook(identidad: string): Promise<string> {
    return this.jwt.signAsync(
      { sub: identidad },
      { audience: AUDIENCIA_FACEBOOK, expiresIn: VIDA_REGISTRO_SEGUNDOS },
    );
  }

  leerAltaFacebook(token: string): string | undefined {
    try {
      return this.jwt.verify<{ sub: string }>(token, {
        audience: AUDIENCIA_FACEBOOK,
      }).sub;
    } catch {
      return undefined;
    }
  }

  private firmarCodigo(nonce: string, codigo: string): Buffer {
    return createHmac('sha256', this.config.getOrThrow<string>('JWT_SECRET'))
      .update(`registro:${nonce}:${codigo}`)
      .digest();
  }
}
