import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'node:crypto';

import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import { RolUsuario } from '../../domain/entities/usuario.entity';
import {
  AccessTokenVerificado,
  MetodoDelPrimerPaso,
  PayloadToken,
  TokenMfaVerificado,
  TokenServicePort,
} from '../../domain/ports/token-service.port';
import { TokenPlano } from '../../domain/value-objects/token-plano.vo';

/** Forma cruda del JWT decodificado, antes de validar que es lo que esperamos. */
interface PayloadCrudo {
  sub?: unknown;
  rol?: unknown;
  aud?: unknown;
  sid?: unknown;
  exp?: unknown;
}

/** Audiencia exclusiva del token intermedio del MFA. */
const AUDIENCIA_MFA = 'duodent-mfa';
const DURACION_TOKEN_MFA_SEGUNDOS = 300;

@Injectable()
export class JwtTokenService implements TokenServicePort {
  private readonly duracionSegundos: number;
  private readonly duracionRefreshSegundos: number;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.duracionSegundos = Number(
      this.config.get<string>('JWT_ACCESS_TTL_SEGUNDOS'),
    );
    this.duracionRefreshSegundos = Number(
      this.config.get<string>('JWT_REFRESH_TTL_SEGUNDOS'),
    );
  }

  async firmarAccessToken(payload: PayloadToken): Promise<string> {
    return this.jwt.signAsync(
      { sub: payload.sub, rol: payload.rol, sid: payload.sid },
      { expiresIn: this.duracionSegundos },
    );
  }

  async verificarAccessToken(token: string): Promise<AccessTokenVerificado> {
    const crudo = await this.jwt.verifyAsync<PayloadCrudo>(token);

    // El JWT venia firmado, pero su forma no esta garantizada por el tipo.
    // Se valida antes de devolverlo como PayloadToken.
    if (typeof crudo.sub !== 'string') {
      throw new Error('Token sin subject valido');
    }
    // Un token intermedio del MFA no abre sesion aunque su firma sea buena.
    // Hoy ya lo rechazaria la falta de `rol`; esta linea no depende de eso.
    if (crudo.aud !== undefined) {
      throw new Error('Token con audiencia no admitida como sesion');
    }
    if (
      typeof crudo.rol !== 'string' ||
      !Object.values(RolUsuario).includes(crudo.rol as RolUsuario)
    ) {
      throw new Error('Token sin rol valido');
    }

    if (typeof crudo.sid !== 'string' || typeof crudo.exp !== 'number') {
      throw new Error('Token sin sesion o expiracion valida');
    }

    return {
      sub: crudo.sub,
      rol: crudo.rol as RolUsuario,
      sid: crudo.sid,
      exp: crudo.exp,
    };
  }

  async sesionVigente(payload: AccessTokenVerificado): Promise<boolean> {
    const vigente = await this.prisma.sesion.findFirst({
      where: {
        id: payload.sid,
        usuarioId: payload.sub,
        fechaCierre: null,
        usuario: { activo: true, rol: payload.rol },
      },
      select: { id: true },
    });

    return vigente !== null && Date.now() < payload.exp * 1000;
  }

  duracionAccessTokenSegundos(): number {
    return this.duracionSegundos;
  }

  /**
   * Refresh token opaco: 32 bytes de randomBytes en hexadecimal.
   *
   * randomBytes y no Math.random(): el segundo es un PRNG no criptografico y
   * su estado interno se puede reconstruir observando salidas anteriores, lo
   * que permitiria predecir tokens futuros. randomBytes toma entropia del
   * sistema operativo (ASVS V6.3.1).
   *
   * 32 bytes = 256 bits. Se codifican en hex y no en base64url porque el
   * alfabeto hexadecimal es el que valida TokenPlano, y porque es seguro en
   * cookies sin escapar nada.
   *
   * No es un JWT a proposito: ver la justificacion en TokenServicePort.
   */
  generarRefreshToken(): TokenPlano {
    return TokenPlano.crear(randomBytes(32).toString('hex'));
  }

  duracionRefreshTokenSegundos(): number {
    return this.duracionRefreshSegundos;
  }

  async firmarTokenMfa(
    usuarioId: string,
    metodo: MetodoDelPrimerPaso,
  ): Promise<string> {
    return this.jwt.signAsync(
      { sub: usuarioId, met: metodo },
      { expiresIn: DURACION_TOKEN_MFA_SEGUNDOS, audience: AUDIENCIA_MFA },
    );
  }

  async verificarTokenMfa(token: string): Promise<TokenMfaVerificado> {
    const crudo = await this.jwt.verifyAsync<PayloadCrudo & { met?: unknown }>(
      token,
      { audience: AUDIENCIA_MFA },
    );

    if (typeof crudo.sub !== 'string') {
      throw new Error('Token MFA sin subject valido');
    }

    return {
      usuarioId: crudo.sub,
      metodo: crudo.met === 'GOOGLE' || crudo.met === 'FACEBOOK'
        ? crudo.met
        : 'PASSWORD',
    };
  }

  duracionTokenMfaSegundos(): number {
    return DURACION_TOKEN_MFA_SEGUNDOS;
  }
}
