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
import { cargarCuentaAjena } from '../cuenta-ajena';

/**
 * Desactivacion o reactivacion de una cuenta ajena por un SUPERADMIN.
 *
 * Desactivar es la forma de retirar el acceso a alguien SIN borrar nada: la
 * cuenta sigue referenciada por citas, fichas y movimientos que firmo, y esa
 * cadena de responsabilidad no se puede romper. Desactivar tambien cierra sus
 * sesiones (lo hace el repositorio en la misma transaccion).
 *
 * Pedir el estado que ya tiene no escribe ni audita (idempotente).
 *
 * @throws OperacionSobreCuentaPropiaError si es la cuenta del solicitante (403).
 * @throws UsuarioNoEncontradoError si no existe (404).
 * @throws UltimoSuperadminError si desactivaria al ultimo SUPERADMIN activo (403).
 */
@Injectable()
export class CambiarEstadoUsuarioUseCase {
  constructor(
    @Inject(ADMINISTRACION_USUARIOS_REPOSITORY)
    private readonly usuarios: AdministracionUsuariosRepositoryPort,
    @Inject(AUDITORIA_PORT) private readonly auditoria: AuditoriaPort,
  ) {}

  async ejecutar(
    id: string,
    activo: boolean,
    solicitante: Solicitante,
  ): Promise<Usuario> {
    const actual = await cargarCuentaAjena(this.usuarios, id, solicitante);
    if (actual.activo === activo) {
      return actual;
    }

    const cambiado = activo ? actual.reactivar() : actual.desactivar();
    await this.usuarios.guardarCambioAdministrativo(cambiado);

    this.auditoria.registrar({
      accion: activo
        ? AccionAuditada.USUARIO_REACTIVADO
        : AccionAuditada.USUARIO_DESACTIVADO,
      traceId: randomUUID(),
      usuarioId: solicitante.usuarioId,
      recursoAfectado: `usuarios/${id}`,
      metadata: { rol: cambiado.rol },
    });

    return cambiado;
  }
}
