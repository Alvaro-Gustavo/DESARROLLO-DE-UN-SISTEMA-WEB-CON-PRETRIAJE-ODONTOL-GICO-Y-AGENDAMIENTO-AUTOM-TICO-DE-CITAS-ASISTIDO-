import { RolUsuario } from '../../modules/auth/domain/entities/usuario.entity';

/**
 * Quien pide la operacion, tal y como lo resolvio JwtAuthGuard desde el token.
 *
 * Los casos de uso lo reciben como un argumento mas, en vez de leerlo de la
 * peticion HTTP: la capa de aplicacion no conoce Express. Eso permite ademas
 * probar las reglas de acceso sin levantar un servidor.
 *
 * Por que la autorizacion tambien vive en el caso de uso y no solo en los
 * guards: RolesGuard sabe si un ODONTOLOGO puede entrar al endpoint, pero no si
 * ESTE paciente es suyo. La pregunta "¿este recurso concreto te corresponde?"
 * necesita cargar el recurso, y eso ya es logica de negocio (ASVS V4.1.3).
 *
 * Importa RolUsuario del modulo de identidad, que es su fuente de verdad. La
 * equivalencia con el enum de Prisma la vigila rol-usuario.spec.ts.
 */
export interface Solicitante {
  readonly usuarioId: string;
  readonly rol: RolUsuario;
}

/** Roles del personal de la clinica: ven cualquier ficha, no solo la suya. */
export const ROLES_PERSONAL: readonly RolUsuario[] = [
  RolUsuario.SUPERADMIN,
  RolUsuario.RECEPCIONISTA,
  RolUsuario.ODONTOLOGO,
];

export const esPersonal = (solicitante: Solicitante): boolean =>
  ROLES_PERSONAL.includes(solicitante.rol);
