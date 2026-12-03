import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import {
  AUDITORIA_PORT,
  AccionAuditada,
  AuditoriaPort,
} from '../../../../shared/domain/ports/auditoria.port';
import {
  CIFRADOR,
  CifradorPort,
} from '../../../fichas-clinicas/domain/ports/cifrador.port';
import {
  CodigoMfaInvalidoError,
  MfaNoIniciadoError,
  MfaYaActivoError,
} from '../../domain/errors/auth.errors';
import {
  MFA_REPOSITORY,
  MfaRepositoryPort,
} from '../../domain/ports/mfa.repository.port';
import { TOTP_PORT, TotpPort } from '../../domain/ports/totp.port';
import {
  esCodigoTotp,
  generarCodigosDeRecuperacion,
  hashearCodigoDeRecuperacion,
} from '../codigos-de-recuperacion';

export interface ConfirmarMfaComando {
  readonly usuarioId: string;
  readonly codigo: string;
}

/**
 * Paso 2 del alta: el primer codigo de la aplicacion activa el MFA.
 *
 * Devuelve los codigos de recuperacion EN CLARO y es la unica vez que existen
 * asi: la base solo guarda su hash. La pantalla tiene que pedir que se anoten.
 *
 * Un codigo erroneo aqui NO suma intentos fallidos a la cuenta: quien llega ya
 * tiene sesion, y equivocarse al copiar seis digitos no es un ataque. El
 * limite lo pone el throttler de la ruta.
 */
@Injectable()
export class ConfirmarMfaUseCase {
  constructor(
    @Inject(MFA_REPOSITORY)
    private readonly mfa: MfaRepositoryPort,
    @Inject(TOTP_PORT)
    private readonly totp: TotpPort,
    @Inject(CIFRADOR)
    private readonly cifrador: CifradorPort,
    @Inject(AUDITORIA_PORT)
    private readonly auditoria: AuditoriaPort,
  ) {}

  async ejecutar(
    comando: ConfirmarMfaComando,
  ): Promise<{ codigosDeRecuperacion: string[] }> {
    const estado = await this.mfa.leerEstado(comando.usuarioId);

    if (estado?.activo === true) {
      throw new MfaYaActivoError();
    }
    if (estado === null || estado.secretoCifrado === null) {
      throw new MfaNoIniciadoError();
    }

    const secreto = this.cifrador.descifrar(
      Buffer.from(estado.secretoCifrado, 'base64'),
    );

    const paso = esCodigoTotp(comando.codigo)
      ? this.totp.verificar(comando.codigo, secreto)
      : null;
    if (
      paso === null ||
      !(await this.mfa.registrarCodigoUsado(
        comando.usuarioId, paso, estado.secretoCifrado, comando.codigo,
      ))
    ) {
      throw new CodigoMfaInvalidoError();
    }

    const codigos = generarCodigosDeRecuperacion();
    const activado = await this.mfa.activar(
      comando.usuarioId,
      codigos.map(hashearCodigoDeRecuperacion),
      estado.secretoCifrado,
    );

    if (!activado) {
      throw new MfaYaActivoError();
    }

    this.auditoria.registrar({
      accion: AccionAuditada.MFA_ACTIVADO,
      traceId: randomUUID(),
      usuarioId: comando.usuarioId,
      recursoAfectado: `usuarios/${comando.usuarioId}`,
      metadata: { codigosDeRecuperacion: codigos.length },
    });

    return { codigosDeRecuperacion: codigos };
  }
}
