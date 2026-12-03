import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { RolUsuario } from '../../domain/entities/usuario.entity';
import { ROLES_REQUERIDOS } from '../decorators/roles.decorator';
import type { PeticionAutenticada } from '../peticion-autenticada';

/**
 * Autorizacion por rol (RBAC).
 *
 * Se registra global DESPUES de JwtAuthGuard, porque depende de la identidad
 * que aquel adjunta. Si se invirtiera el orden, este guard no encontraria
 * `peticion.usuario` y dejaria pasar todo.
 *
 * Sin @Roles en el endpoint no hace nada: basta con estar autenticado. La
 * diferencia entre 401 y 403 es deliberada — 401 dice "no se quien eres", 403
 * dice "se quien eres y no te corresponde". Devolver 401 en el segundo caso
 * haria que el cliente intentara renovar la sesion en bucle sin remedio.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(contexto: ExecutionContext): boolean {
    const rolesRequeridos = this.reflector.getAllAndOverride<RolUsuario[]>(
      ROLES_REQUERIDOS,
      [contexto.getHandler(), contexto.getClass()],
    );

    if (rolesRequeridos === undefined || rolesRequeridos.length === 0) {
      return true;
    }

    const peticion = contexto.switchToHttp().getRequest<PeticionAutenticada>();
    const usuario = peticion.usuario;

    // Defensa en profundidad: si falta la identidad es que el endpoint lleva
    // @Roles y @Publico a la vez, una combinacion contradictoria. Se falla
    // cerrado en vez de dejar pasar.
    if (usuario === undefined) {
      throw new ForbiddenException('Acceso denegado');
    }

    if (!rolesRequeridos.includes(usuario.rol)) {
      // Mensaje generico: no se enumeran los roles que SI valdrian.
      throw new ForbiddenException('Acceso denegado');
    }

    return true;
  }
}
