import { Solicitante } from '../../../shared/domain/solicitante';
import { Usuario } from '../domain/entities/usuario.entity';
import {
  OperacionSobreCuentaPropiaError,
  UsuarioNoEncontradoError,
} from '../domain/errors/usuarios.errors';
import { AdministracionUsuariosRepositoryPort } from '../domain/ports/administracion-usuarios.repository.port';

/**
 * Carga la cuenta que un SUPERADMIN quiere modificar y exige que NO sea la suya.
 *
 * Compartido por los tres casos de uso que modifican una cuenta (rol, estado y
 * contrasena) para que la regla viva en un solo sitio: una copia por caso de
 * uso es justo lo que permite que una via nueva la olvide.
 *
 * La comprobacion de "propia" va ANTES de cargar: no hace falta leer la base
 * para saber que el id es el del solicitante, y asi el error es el mismo exista
 * o no la cuenta.
 *
 * @throws OperacionSobreCuentaPropiaError si `id` es la cuenta del solicitante.
 * @throws UsuarioNoEncontradoError si la cuenta no existe.
 */
export async function cargarCuentaAjena(
  usuarios: AdministracionUsuariosRepositoryPort,
  id: string,
  solicitante: Solicitante,
): Promise<Usuario> {
  if (id === solicitante.usuarioId) {
    throw new OperacionSobreCuentaPropiaError();
  }

  const usuario = await usuarios.buscarPorId(id);
  if (usuario === null) {
    throw new UsuarioNoEncontradoError();
  }
  return usuario;
}
