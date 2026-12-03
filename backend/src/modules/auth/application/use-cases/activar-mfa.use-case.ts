import { Inject, Injectable } from '@nestjs/common';

import {
  CIFRADOR,
  CifradorPort,
} from '../../../fichas-clinicas/domain/ports/cifrador.port';
import { MfaYaActivoError, TokenInvalidoError } from '../../domain/errors/auth.errors';
import {
  MFA_REPOSITORY,
  MfaRepositoryPort,
} from '../../domain/ports/mfa.repository.port';
import { TOTP_PORT, TotpPort } from '../../domain/ports/totp.port';
import {
  USUARIO_REPOSITORY,
  UsuarioRepositoryPort,
} from '../../domain/ports/usuario.repository.port';

export interface AltaDeMfa {
  /** `otpauth://totp/Duodent:correo?secret=...&issuer=Duodent` */
  readonly otpauthUrl: string;
  /** La misma URI como QR (data URL PNG). */
  readonly qrDataUrl: string;
  /** El secreto en base32, para teclearlo si la camara no lee el QR. */
  readonly secreto: string;
}

/**
 * Paso 1 del alta del segundo factor: genera el secreto y lo devuelve como QR.
 *
 * EL MFA NO QUEDA ACTIVO AQUI. El secreto se guarda cifrado como «pendiente» y
 * solo se activa cuando la persona demuestra, con un primer codigo, que su
 * aplicacion lo leyo bien (`ConfirmarMfaUseCase`). Activarlo ya dejaria fuera
 * a quien escaneo mal el QR o cerro la pantalla antes de tiempo.
 *
 * Repetir este paso antes de confirmar REEMPLAZA el secreto pendiente: el QR
 * anterior deja de valer, que es lo esperable al pulsar «generar otro».
 */
@Injectable()
export class ActivarMfaUseCase {
  constructor(
    @Inject(USUARIO_REPOSITORY)
    private readonly usuarios: UsuarioRepositoryPort,
    @Inject(MFA_REPOSITORY)
    private readonly mfa: MfaRepositoryPort,
    @Inject(TOTP_PORT)
    private readonly totp: TotpPort,
    @Inject(CIFRADOR)
    private readonly cifrador: CifradorPort,
  ) {}

  async ejecutar(usuarioId: string): Promise<AltaDeMfa> {
    const usuario = await this.usuarios.buscarPorId(usuarioId);

    // El token era valido pero la cuenta ya no existe: misma respuesta que una
    // sesion caducada.
    if (usuario === null) {
      throw new TokenInvalidoError();
    }
    if (usuario.mfaActivo) {
      throw new MfaYaActivoError();
    }

    const secreto = this.totp.generarSecreto();
    const guardado = await this.mfa.guardarSecretoPendiente(
      usuarioId,
      this.cifrador.cifrar(secreto).toString('base64'),
    );

    // Otra pestana termino el alta entre la lectura y la escritura.
    if (!guardado) {
      throw new MfaYaActivoError();
    }

    const otpauthUrl = this.totp.uriDeAlta(usuario.email.valor, secreto);

    return {
      otpauthUrl,
      qrDataUrl: await this.totp.imagenQr(otpauthUrl),
      secreto,
    };
  }
}
