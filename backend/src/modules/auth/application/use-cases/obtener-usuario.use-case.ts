import { Inject, Injectable } from '@nestjs/common';

import { Usuario } from '../../domain/entities/usuario.entity';
import { UsuarioNoEncontradoError } from '../../domain/errors/usuarios.errors';
import {
  ADMINISTRACION_USUARIOS_REPOSITORY,
  AdministracionUsuariosRepositoryPort,
} from '../../domain/ports/administracion-usuarios.repository.port';

/**
 * Detalle de una cuenta para el panel de administracion (solo SUPERADMIN).
 *
 * @throws UsuarioNoEncontradoError si no existe (404).
 */
@Injectable()
export class ObtenerUsuarioUseCase {
  constructor(
    @Inject(ADMINISTRACION_USUARIOS_REPOSITORY)
    private readonly usuarios: AdministracionUsuariosRepositoryPort,
  ) {}

  async ejecutar(id: string): Promise<Usuario> {
    const usuario = await this.usuarios.buscarPorId(id);
    if (usuario === null) {
      throw new UsuarioNoEncontradoError();
    }
    return usuario;
  }
}
