import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';

import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import {
  ActivarMfaUseCase,
  AltaDeMfa,
} from '../../application/use-cases/activar-mfa.use-case';
import { ConfirmarMfaUseCase } from '../../application/use-cases/confirmar-mfa.use-case';
import { RolUsuario } from '../../domain/entities/usuario.entity';
import {
  USUARIO_REPOSITORY,
  UsuarioRepositoryPort,
} from '../../domain/ports/usuario.repository.port';
import { Roles } from '../decorators/roles.decorator';
import { UsuarioActual } from '../decorators/usuario-actual.decorator';
import { CodigoMfaDto } from '../dtos/mfa.dto';
import type { UsuarioAutenticado } from '../peticion-autenticada';

/**
 * Alta del segundo factor desde la vista «Seguridad» del personal.
 *
 * TODOS LOS ROLES (2026-10-12). El paciente tambien puede activarlo, y desde
 * entonces el acceso con Google tampoco se lo salta: con MFA activo, Google es
 * solo el primer paso y el login pide el codigo (`LoginFederadoUseCase`).
 *
 * El segundo paso del LOGIN (`POST /auth/mfa/verificar`) no esta aqui sino en
 * `AuthController`, porque escribe las cookies de sesion con sus helpers.
 */
@Controller('auth/mfa')
@Roles(
  RolUsuario.SUPERADMIN,
  RolUsuario.ODONTOLOGO,
  RolUsuario.RECEPCIONISTA,
  RolUsuario.PACIENTE,
)
export class MfaController {
  constructor(
    private readonly activarMfa: ActivarMfaUseCase,
    private readonly confirmarMfa: ConfirmarMfaUseCase,
    @Inject(USUARIO_REPOSITORY)
    private readonly usuarios: UsuarioRepositoryPort,
  ) {}

  /** ¿Tiene esta cuenta el MFA activo? Lo pinta la vista de seguridad. */
  @Get('estado')
  @HttpCode(HttpStatus.OK)
  async estado(
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<{ activo: boolean }> {
    const cuenta = await this.usuarios.buscarPorId(usuario.id);
    return { activo: cuenta?.mfaActivo ?? false };
  }

  /** Paso 1: secreto nuevo, devuelto como URI `otpauth://` y como QR. */
  @Post('activar')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  activar(@UsuarioActual() usuario: UsuarioAutenticado): Promise<AltaDeMfa> {
    return this.activarMfa.ejecutar(usuario.id);
  }

  /**
   * Paso 2: el primer codigo activa el MFA y devuelve los codigos de
   * recuperacion, por unica vez. 10 por minuto: margen para equivocarse al
   * copiar, no para probar el millon de combinaciones.
   */
  @Post('confirmar')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard, CsrfGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  confirmar(
    @Body() dto: CodigoMfaDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<{ codigosDeRecuperacion: string[] }> {
    return this.confirmarMfa.ejecutar({
      usuarioId: usuario.id,
      codigo: dto.codigo,
    });
  }
}
