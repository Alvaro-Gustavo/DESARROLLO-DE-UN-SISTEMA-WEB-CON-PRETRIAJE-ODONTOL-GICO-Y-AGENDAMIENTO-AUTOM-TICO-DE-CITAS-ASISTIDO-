import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import {
  AUDITORIA_PORT,
  AccionAuditada,
  AuditoriaPort,
} from '../../../../shared/domain/ports/auditoria.port';
import {
  MotivoCierreSesion,
  SESION_REPOSITORY,
  SesionRepositoryPort,
} from '../../domain/ports/sesion.repository.port';
import {
  REFRESH_TOKEN_REPOSITORY,
  RefreshTokenRepositoryPort,
} from '../../domain/ports/refresh-token.repository.port';
import {
  TOKEN_HASHER,
  TokenHasherPort,
} from '../../domain/ports/token-hasher.port';
import { TokenPlano } from '../../domain/value-objects/token-plano.vo';

export interface CerrarSesionComando {
  /** El refresh token de la cookie. Puede venir ausente o malformado. */
  readonly refreshToken?: string;
}

/** Cierre idempotente de la sesion asociada a un refresh token vigente. */
@Injectable()
export class CerrarSesionUseCase {
  constructor(
    @Inject(REFRESH_TOKEN_REPOSITORY)
    private readonly refreshTokens: RefreshTokenRepositoryPort,
    @Inject(TOKEN_HASHER)
    private readonly hasher: TokenHasherPort,
    @Inject(SESION_REPOSITORY)
    private readonly sesiones: SesionRepositoryPort,
    @Inject(AUDITORIA_PORT)
    private readonly auditoria: AuditoriaPort,
  ) {}

  async ejecutar(comando: CerrarSesionComando): Promise<void> {
    if (
      typeof comando.refreshToken !== 'string' ||
      comando.refreshToken.length === 0
    ) {
      // Sin cookie no hay nada que revocar. El controlador limpia igualmente.
      return;
    }

    let token: TokenPlano;
    try {
      token = TokenPlano.crear(comando.refreshToken);
    } catch {
      return;
    }

    const tokenHash = this.hasher.hashear(token);
    const registro = await this.refreshTokens.buscarPorHash(tokenHash);

    // Una copia ya consumida no permite cerrar la sesion del titular.
    if (registro === null || registro.revocado) {
      return;
    }

    let cerrada: boolean;
    if (registro.sesionId === null) {
      await this.refreshTokens.revocarPorHash(tokenHash);
      cerrada = true;
    } else {
      cerrada = await this.sesiones.cerrar(
        registro.usuarioId,
        registro.sesionId,
        MotivoCierreSesion.LOGOUT,
      );
    }

    if (cerrada) {
      this.auditoria.registrar({
        accion: AccionAuditada.LOGOUT,
        traceId: randomUUID(),
        usuarioId: registro.usuarioId,
        recursoAfectado:
          registro.sesionId === null ? undefined : `sesiones/${registro.sesionId}`,
      });
    }
  }
}
