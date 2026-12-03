import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';

import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import {
  ListarSesionesDeUsuarioUseCase,
  RevocarSesionUseCase,
} from '../../application/use-cases/sesiones-de-usuario.use-cases';
import { RolUsuario } from '../../domain/entities/usuario.entity';
import type { ResumenDeSesion } from '../../domain/ports/sesion.repository.port';
import { Roles } from '../decorators/roles.decorator';
import { UsuarioActual } from '../decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../peticion-autenticada';

/**
 * Control de sesiones activas para el SUPERADMIN. Subrecurso de `usuarios`,
 * junto a la administracion de cuentas: el prefijo ya pasa por el proxy de Next.
 */
@Controller('usuarios/:id/sesiones')
@Roles(RolUsuario.SUPERADMIN)
export class SesionesController {
  constructor(
    private readonly listarSesiones: ListarSesionesDeUsuarioUseCase,
    private readonly revocarSesion: RevocarSesionUseCase,
  ) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  listar(
    @Param('id', new ParseUUIDPipe({ version: '4' })) usuarioId: string,
  ): Promise<ResumenDeSesion[]> {
    return this.listarSesiones.ejecutar(usuarioId);
  }

  /** POST y no DELETE: la fila no se borra, se cierra con motivo y fecha. */
  @Post(':sesionId/revocar')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(CsrfGuard)
  async revocar(
    @Param('id', new ParseUUIDPipe({ version: '4' })) usuarioId: string,
    @Param('sesionId', new ParseUUIDPipe({ version: '4' })) sesionId: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<void> {
    await this.revocarSesion.ejecutar({
      usuarioId,
      sesionId,
      revocadaPor: usuario.id,
    });
  }
}
