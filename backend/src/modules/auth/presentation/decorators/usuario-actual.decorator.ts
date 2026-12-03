import { ExecutionContext, createParamDecorator } from '@nestjs/common';

import type {
  PeticionAutenticada,
  UsuarioAutenticado,
} from '../peticion-autenticada';

/**
 * Inyecta la identidad del token en un parametro del controlador.
 *
 * Evita que cada endpoint repita `@Req() req` y hurgue en `req.usuario`, que es
 * donde se cuelan los `any`. Aqui el tipo queda fijado en un unico sitio.
 *
 * Solo tiene sentido en rutas protegidas. En una @Publico devuelve undefined,
 * y el tipo lo refleja en vez de mentir con un non-null assertion.
 */
export const UsuarioActual = createParamDecorator(
  (_datos: unknown, contexto: ExecutionContext): UsuarioAutenticado | undefined =>
    contexto.switchToHttp().getRequest<PeticionAutenticada>().usuario,
);
