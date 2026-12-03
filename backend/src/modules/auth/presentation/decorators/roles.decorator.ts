import { SetMetadata } from '@nestjs/common';

import { RolUsuario } from '../../domain/entities/usuario.entity';

export const ROLES_REQUERIDOS = 'roles_requeridos';

/**
 * Restringe un endpoint a los roles indicados.
 *
 * Sin este decorador, un endpoint solo exige estar autenticado: cualquier
 * usuario con sesion valida entra. Con el, RolesGuard comprueba ademas que el
 * rol del token este en la lista.
 *
 * Usa el enum del DOMINIO, no el de Prisma. La equivalencia entre ambos la
 * vigila rol-usuario.spec.ts.
 */
export const Roles = (...roles: RolUsuario[]) =>
  SetMetadata(ROLES_REQUERIDOS, roles);
