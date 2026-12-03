import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import {
  AccionAuditada,
  AUDITORIA_PORT,
  type AuditoriaPort,
} from '../../../../shared/domain/ports/auditoria.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { Usuario } from '../../domain/entities/usuario.entity';
import {
  ADMINISTRACION_USUARIOS_REPOSITORY,
  AdministracionUsuariosRepositoryPort,
} from '../../domain/ports/administracion-usuarios.repository.port';
import {
  PASSWORD_HASHER,
  PasswordHasherPort,
} from '../../domain/ports/password-hasher.port';
import { PasswordPlana } from '../../domain/value-objects/password-plana.vo';
import { cargarCuentaAjena } from '../cuenta-ajena';

/**
 * Contrasena asignada por un SUPERADMIN a una cuenta ajena.
 *
 * Es la respuesta a "no puedo entrar": tambien levanta el bloqueo temporal y
 * cierra todas las sesiones abiertas con la credencial anterior. No se puede
 * usar sobre la propia cuenta: cambiar la contrasena propia debe exigir la
 * actual, y ese flujo autogestionado esta pendiente.
 *
 * @throws ValorInvalidoError si la contrasena no cumple la politica (400).
 * @throws OperacionSobreCuentaPropiaError si es la cuenta del solicitante (403).
 * @throws UsuarioNoEncontradoError si no existe (404).
 */
@Injectable()
export class RestablecerPasswordUsuarioUseCase {
  constructor(
    @Inject(ADMINISTRACION_USUARIOS_REPOSITORY)
    private readonly usuarios: AdministracionUsuariosRepositoryPort,
    @Inject(PASSWORD_HASHER) private readonly hasher: PasswordHasherPort,
    @Inject(AUDITORIA_PORT) private readonly auditoria: AuditoriaPort,
  ) {}

  async ejecutar(
    id: string,
    passwordNueva: string,
    solicitante: Solicitante,
  ): Promise<Usuario> {
    // La politica se valida antes de cargar nada ni de hashear.
    const password = PasswordPlana.crear(passwordNueva);
    const actual = await cargarCuentaAjena(this.usuarios, id, solicitante);

    const cambiado = actual.restablecerPassword(
      await this.hasher.hashear(password),
    );
    await this.usuarios.guardarCambioAdministrativo(cambiado);

    this.auditoria.registrar({
      accion: AccionAuditada.USUARIO_PASSWORD_RESTABLECIDA,
      traceId: randomUUID(),
      usuarioId: solicitante.usuarioId,
      recursoAfectado: `usuarios/${id}`,
      metadata: { rol: cambiado.rol },
    });

    return cambiado;
  }
}
