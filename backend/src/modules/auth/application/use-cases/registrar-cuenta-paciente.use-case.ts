import { Inject, Injectable } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';

import {
  AUDITORIA_PORT,
  AccionAuditada,
  AuditoriaPort,
} from '../../../../shared/domain/ports/auditoria.port';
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

@Injectable()
export class RegistrarCuentaPacienteUseCase {
  constructor(
    @Inject(ADMINISTRACION_USUARIOS_REPOSITORY)
    private readonly cuentas: AdministracionUsuariosRepositoryPort,
    @Inject(PASSWORD_HASHER) private readonly hasher: PasswordHasherPort,
    @Inject(AUDITORIA_PORT) private readonly auditoria: AuditoriaPort,
  ) {}

  async ejecutar(datos: {
    emailVerificado: string;
    credencial: { password: string } | { identidadFacebook: string };
  }): Promise<Usuario> {
    const identidadFacebook =
      'identidadFacebook' in datos.credencial
        ? datos.credencial.identidadFacebook
        : undefined;
    const password = PasswordPlana.crear(
      'password' in datos.credencial
        ? datos.credencial.password
        : randomBytes(48).toString('base64url'),
    );
    const usuario = await this.cuentas.crear({
      email: Email.crear(datos.emailVerificado),
      passwordHash: await this.hasher.hashear(password),
      rol: RolUsuario.PACIENTE,
      identidadFacebook,
    });

    this.auditoria.registrar({
      accion: AccionAuditada.USUARIO_CREADO,
      traceId: randomUUID(),
      usuarioId: usuario.id,
      recursoAfectado: `usuarios/${usuario.id}`,
      metadata: {
        rol: usuario.rol,
        origen: identidadFacebook ? 'FACEBOOK' : 'CORREO',
      },
    });
    return usuario;
  }
}
