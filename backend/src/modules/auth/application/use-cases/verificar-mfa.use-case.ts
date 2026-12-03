import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import {
  AUDITORIA_PORT,
  AccionAuditada,
  AuditoriaPort,
} from '../../../../shared/domain/ports/auditoria.port';
import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';
import {
  CIFRADOR,
  CifradorPort,
} from '../../../fichas-clinicas/domain/ports/cifrador.port';
import { RolUsuario, Usuario } from '../../domain/entities/usuario.entity';
import {
  CodigoMfaInvalidoError,
  TokenInvalidoError,
} from '../../domain/errors/auth.errors';
import {
  MFA_REPOSITORY,
  MfaRepositoryPort,
} from '../../domain/ports/mfa.repository.port';
import {
  ContextoDeAcceso,
  MetodoAutenticacion,
} from '../../domain/ports/sesion.repository.port';
import {
  MetodoDelPrimerPaso,
  TOKEN_SERVICE,
  TokenMfaVerificado,
  TokenServicePort,
} from '../../domain/ports/token-service.port';
import { TOTP_PORT, TotpPort } from '../../domain/ports/totp.port';
import {
  USUARIO_REPOSITORY,
  UsuarioRepositoryPort,
} from '../../domain/ports/usuario.repository.port';
import {
  esCodigoTotp,
  hashearCodigoDeRecuperacion,
} from '../codigos-de-recuperacion';
import {
  EmisorDeSesion,
  SesionEmitida,
} from '../services/emisor-de-sesion.service';

export interface VerificarMfaComando {
  /** El token intermedio que dejo `POST /auth/login`. */
  readonly tokenMfa: string | undefined;
  /** Seis digitos de la aplicacion, o un codigo de recuperacion. */
  readonly codigo: string;
  readonly acceso: ContextoDeAcceso;
}

/**
 * Segundo paso del login: el codigo cambia el token intermedio por la sesion.
 *
 * LOS FALLOS CUENTAN COMO LOS DE CONTRASENA. Cada codigo erroneo suma un intento
 * a la cuenta y el quinto la bloquea 15 minutos, igual que en el primer paso.
 * Sin eso, quien tuviera la contrasena podria recorrer el millon de codigos
 * posibles pidiendo un token intermedio nuevo cada vez.
 *
 * EL ESTADO DE LA CUENTA SE COMPRUEBA OTRA VEZ: en los 5 minutos del token
 * intermedio la cuenta pudo desactivarse o bloquearse.
 */
@Injectable()
export class VerificarMfaUseCase {
  constructor(
    @Inject(TOKEN_SERVICE)
    private readonly tokens: TokenServicePort,
    @Inject(USUARIO_REPOSITORY)
    private readonly usuarios: UsuarioRepositoryPort,
    @Inject(MFA_REPOSITORY)
    private readonly mfa: MfaRepositoryPort,
    @Inject(TOTP_PORT)
    private readonly totp: TotpPort,
    @Inject(CIFRADOR)
    private readonly cifrador: CifradorPort,
    @Inject(AUDITORIA_PORT)
    private readonly auditoria: AuditoriaPort,
    @Inject(RELOJ)
    private readonly reloj: RelojPort,
    private readonly emisor: EmisorDeSesion,
  ) {}

  async ejecutar(comando: VerificarMfaComando): Promise<SesionEmitida> {
    const ahora = this.reloj.ahora();
    const { usuario, metodo } = await this.usuarioDelToken(comando.tokenMfa);

    if (metodo === 'FACEBOOK' && usuario.rol !== RolUsuario.PACIENTE) {
      throw new TokenInvalidoError();
    }
    usuario.asegurarPuedeAutenticarse(ahora);

    const estado = await this.mfa.leerEstado(usuario.id);

    if (estado === null || !estado.activo || estado.secretoCifrado === null) {
      throw new TokenInvalidoError();
    }

    const codigo = comando.codigo.trim();
    const valido = esCodigoTotp(codigo)
      ? await this.totpValido(usuario.id, codigo, estado.secretoCifrado)
      : await this.recuperacionValida(usuario.id, codigo);

    if (!valido) {
      await this.usuarios.registrarIntentoFallido(usuario.id, ahora);
      throw new CodigoMfaInvalidoError();
    }

    await this.usuarios.actualizarEstadoAutenticacion(
      usuario.registrarAccesoExitoso(),
    );

    return this.emisor.emitir(usuario, {
      ...comando.acceso,
      // El primer paso pudo ser la contrasena o Google: lo dice el token.
      metodo: MetodoAutenticacion[metodo],
      conMfa: true,
    });
  }

  private async usuarioDelToken(
    token: string | undefined,
  ): Promise<{ usuario: Usuario; metodo: MetodoDelPrimerPaso }> {
    if (token === undefined || token.length === 0) {
      throw new TokenInvalidoError();
    }

    let verificado: TokenMfaVerificado;
    try {
      verificado = await this.tokens.verificarTokenMfa(token);
    } catch {
      throw new TokenInvalidoError();
    }

    const usuario = await this.usuarios.buscarPorId(verificado.usuarioId);
    if (usuario === null) {
      throw new TokenInvalidoError();
    }

    return { usuario, metodo: verificado.metodo };
  }

  /** Valido AHORA y no usado antes: `registrarCodigoUsado` es la guarda atomica. */
  private async totpValido(
    usuarioId: string,
    codigo: string,
    secretoCifrado: string,
  ): Promise<boolean> {
    const secreto = this.cifrador.descifrar(
      Buffer.from(secretoCifrado, 'base64'),
    );

    const paso = this.totp.verificar(codigo, secreto);
    return paso !== null &&
      this.mfa.registrarCodigoUsado(usuarioId, paso, secretoCifrado, codigo);
  }

  private async recuperacionValida(
    usuarioId: string,
    codigo: string,
  ): Promise<boolean> {
    const consumido = await this.mfa.consumirCodigoDeRecuperacion(
      usuarioId,
      hashearCodigoDeRecuperacion(codigo),
    );

    if (consumido) {
      // Gastar uno es una senal: o perdio el telefono, o alguien tiene la hoja.
      this.auditoria.registrar({
        accion: AccionAuditada.MFA_CODIGO_RECUPERACION_USADO,
        traceId: randomUUID(),
        usuarioId,
        recursoAfectado: `usuarios/${usuarioId}`,
      });
    }

    return consumido;
  }
}
