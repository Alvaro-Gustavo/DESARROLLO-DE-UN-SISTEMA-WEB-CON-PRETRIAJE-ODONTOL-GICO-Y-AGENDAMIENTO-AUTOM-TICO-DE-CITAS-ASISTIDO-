import { PaginaDe } from '../../../shared/domain/pagina';
import { RolUsuario, Usuario } from '../domain/entities/usuario.entity';

/**
 * Forma con la que una cuenta sale por HTTP hacia el panel de administracion.
 *
 * Se declara campo a campo y NO se serializa la entidad: `passwordHash` vive en
 * ella y un `return usuario` lo publicaria. Tampoco sale `intentosFallidos`:
 * al administrador le basta saber si la cuenta esta bloqueada y hasta cuando.
 */
export interface UsuarioRespuesta {
  readonly id: string;
  readonly email: string;
  readonly rol: RolUsuario;
  readonly activo: boolean;
  readonly mfaActivo: boolean;
  /** Calculado al responder: hay un bloqueo temporal vigente. */
  readonly bloqueado: boolean;
  readonly bloqueadoHasta: string | null;
}

export interface PaginaUsuariosRespuesta {
  readonly items: readonly UsuarioRespuesta[];
  readonly total: number;
  readonly pagina: number;
  readonly tamanoPagina: number;
  readonly totalPaginas: number;
}

export const aUsuarioRespuesta = (usuario: Usuario): UsuarioRespuesta => ({
  id: usuario.id,
  email: usuario.email.valor,
  rol: usuario.rol,
  activo: usuario.activo,
  mfaActivo: usuario.mfaActivo,
  bloqueado: usuario.estaBloqueado(),
  bloqueadoHasta: usuario.bloqueadoHasta?.toISOString() ?? null,
});

export const aPaginaUsuariosRespuesta = (
  pagina: PaginaDe<Usuario>,
): PaginaUsuariosRespuesta => ({
  items: pagina.items.map(aUsuarioRespuesta),
  total: pagina.total,
  pagina: pagina.pagina,
  tamanoPagina: pagina.tamanoPagina,
  totalPaginas: Math.ceil(pagina.total / pagina.tamanoPagina),
});
