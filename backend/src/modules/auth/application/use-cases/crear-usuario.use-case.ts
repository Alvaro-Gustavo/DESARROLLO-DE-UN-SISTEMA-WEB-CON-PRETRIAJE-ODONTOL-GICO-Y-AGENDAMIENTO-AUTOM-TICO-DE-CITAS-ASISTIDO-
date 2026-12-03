import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import {
  AccionAuditada,
  AUDITORIA_PORT,
  type AuditoriaPort,
} from '../../../../shared/domain/ports/auditoria.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario, Usuario } from '../../domain/entities/usuario.entity';
import {
  ADMINISTRACION_USUARIOS_REPOSITORY,
  AdministracionUsuariosRepositoryPort,
} from '../../domain/ports/administracion-usuarios.repository.port';
import {
  PASSWORD_HASHER,
  PasswordHasherPort,
} from '../../domain/ports/password-hasher.port';
import { Email } from '../../domain/value-objects/email.vo';
import { PasswordPlana } from '../../domain/value-objects/password-plana.vo';

export interface CrearUsuarioComando {
  readonly email: string;
  readonly rol: RolUsuario;
  readonly password: string;
}

/**
 * Alta de una cuenta por un SUPERADMIN.
 *
 * Es la UNICA via por la que nace una cuenta en Duodent: no hay auto-registro y
 * el acceso con Google solo localiza cuentas existentes. Dar de alta a una
 * persona sigue siendo un acto administrativo deliberado, y queda auditado.
 *
 * La contrasena inicial la elige el administrador y se comunica por un canal
 * aparte. Que la persona la cambie despues exige un flujo autogestionado (con la
 * contrasena actual) que todavia no existe: es deuda declarada.
 *
 * No crea el perfil (paciente, odontologo, recepcionista): cuenta y perfil son
 * agregados distintos y el perfil se vincula despues desde su propio modulo.
 *
 * @throws ValorInvalidoError si el correo o la contrasena no cumplen su politica.
 * @throws CorreoYaRegistradoError si el correo ya tiene cuenta (409).
 */
@Injectable()
export class CrearUsuarioUseCase {
  constructor(
    @Inject(ADMINISTRACION_USUARIOS_REPOSITORY)
    private readonly usuarios: AdministracionUsuariosRepositoryPort,
    @Inject(PASSWORD_HASHER) private readonly hasher: PasswordHasherPort,
    @Inject(AUDITORIA_PORT) private readonly auditoria: AuditoriaPort,
  ) {}

  async ejecutar(
    comando: CrearUsuarioComando,
    solicitante: Solicitante,
  ): Promise<Usuario> {
    // Ambos value objects validan ANTES de gastar CPU en Argon2id.
    const email = Email.crear(comando.email);
    const password = PasswordPlana.crear(comando.password);

    const usuario = await this.usuarios.crear({
      email,
      rol: comando.rol,
      passwordHash: await this.hasher.hashear(password),
    });

    this.auditoria.registrar({
      accion: AccionAuditada.USUARIO_CREADO,
      traceId: randomUUID(),
      usuarioId: solicitante.usuarioId,
      recursoAfectado: `usuarios/${usuario.id}`,
      // Sin el correo: es dato personal y el id ya identifica la cuenta.
      metadata: { rol: usuario.rol },
    });

    return usuario;
  }
}
