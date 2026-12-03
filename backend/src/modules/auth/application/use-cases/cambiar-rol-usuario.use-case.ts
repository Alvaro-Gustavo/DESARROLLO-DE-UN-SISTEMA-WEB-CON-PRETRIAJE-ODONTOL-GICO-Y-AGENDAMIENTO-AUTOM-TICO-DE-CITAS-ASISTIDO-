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
import { cargarCuentaAjena } from '../cuenta-ajena';

/**
 * Cambio de rol de una cuenta ajena por un SUPERADMIN.
 *
 * No exige que el perfil coincida con el rol nuevo (una cuenta ODONTOLOGO sin
 * perfil de doctor es posible), igual que el alta de perfiles no exige el rol:
 * son agregados distintos y el orden natural de alta los ajusta por separado.
 *
 * Pedir el rol que ya tiene no escribe ni audita: es idempotente, y una fila de
 * auditoria sobre un cambio que no ocurrio no se podria retirar.
 *
 * @throws OperacionSobreCuentaPropiaError si es la cuenta del solicitante (403).
 * @throws UsuarioNoEncontradoError si no existe (404).
 * @throws UltimoSuperadminError si degradaria al ultimo SUPERADMIN activo (403).
 */
@Injectable()
export class CambiarRolUsuarioUseCase {
  constructor(
    @Inject(ADMINISTRACION_USUARIOS_REPOSITORY)
    private readonly usuarios: AdministracionUsuariosRepositoryPort,
    @Inject(AUDITORIA_PORT) private readonly auditoria: AuditoriaPort,
  ) {}

  async ejecutar(
    id: string,
    nuevoRol: RolUsuario,
    solicitante: Solicitante,
  ): Promise<Usuario> {
    const actual = await cargarCuentaAjena(this.usuarios, id, solicitante);
    if (actual.rol === nuevoRol) {
      return actual;
    }

    const cambiado = actual.cambiarRol(nuevoRol);
    await this.usuarios.guardarCambioAdministrativo(cambiado);

    // Despues de confirmar: lo auditado es un hecho consumado.
    this.auditoria.registrar({
      accion: AccionAuditada.USUARIO_ROL_CAMBIADO,
      traceId: randomUUID(),
      usuarioId: solicitante.usuarioId,
      recursoAfectado: `usuarios/${id}`,
      metadata: { rolAnterior: actual.rol, rolNuevo: nuevoRol },
    });

    return cambiado;
  }
}
