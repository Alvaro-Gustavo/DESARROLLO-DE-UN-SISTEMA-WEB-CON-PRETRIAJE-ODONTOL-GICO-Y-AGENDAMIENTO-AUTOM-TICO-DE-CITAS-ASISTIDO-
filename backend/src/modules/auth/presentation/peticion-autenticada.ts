import type { Request } from 'express';

import { RolUsuario } from '../domain/entities/usuario.entity';

/**
 * Identidad extraida del access token y adjuntada a la peticion por
 * JwtAuthGuard.
 *
 * Contiene solo lo que viaja en el JWT: id y rol. Sin email ni nombre —el
 * payload no lleva PII a proposito, ver PayloadToken—. Si un endpoint necesita
 * mas datos del usuario, los pide al repositorio; no se ensancha el token.
 */
export interface UsuarioAutenticado {
  readonly id: string;
  readonly rol: RolUsuario;
  readonly sesionId: string;
  readonly expiraEn: number;
}

/**
 * Peticion con identidad ya resuelta.
 *
 * `usuario` es opcional en el tipo porque en una ruta @Publico no existe. Los
 * endpoints protegidos pueden asumir que esta presente: JwtAuthGuard lanza 401
 * antes de llegar al controlador si no pudo resolverla.
 */
export interface PeticionAutenticada extends Request {
  usuario?: UsuarioAutenticado;
}
