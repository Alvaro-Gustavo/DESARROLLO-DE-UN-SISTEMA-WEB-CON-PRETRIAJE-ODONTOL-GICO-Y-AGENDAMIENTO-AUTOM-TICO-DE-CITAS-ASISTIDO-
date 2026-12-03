import { Controller, Get, HttpCode, HttpStatus } from '@nestjs/common';

import { RolUsuario } from '../../domain/entities/usuario.entity';
import { Roles } from '../decorators/roles.decorator';
import { UsuarioActual } from '../decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../peticion-autenticada';

/**
 * Endpoints que consumen la identidad del access token.
 *
 * No lleva @Publico(), asi que JwtAuthGuard —global— exige token valido en
 * todos ellos. Es el primer consumidor real de verificarAccessToken: hasta
 * ahora el sistema emitia access tokens que nadie comprobaba.
 */
@Controller('perfil')
export class PerfilController {
  /**
   * Identidad de la sesion en curso.
   *
   * Devuelve solo lo que viaja en el token. Si el cliente necesita nombre o
   * email, se consultan al repositorio: el JWT no lleva PII a proposito, para
   * que interceptarlo no revele datos personales (ASVS V3.5).
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  obtener(@UsuarioActual() usuario: UsuarioAutenticado): UsuarioAutenticado {
    return usuario;
  }

  /**
   * Endpoint restringido por rol. Existe para que la autorizacion RBAC quede
   * cubierta por las pruebas E2E con un caso real, y no solo declarada.
   */
  @Get('solo-superadmin')
  @HttpCode(HttpStatus.OK)
  @Roles(RolUsuario.SUPERADMIN)
  soloSuperadmin(): { ok: boolean } {
    return { ok: true };
  }
}
