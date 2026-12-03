import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';

import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Publico } from '../../../auth/presentation/decorators/publico.decorator';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import { OPCIONES_DE_SUBIDA } from '../../../servicios-portal/presentation/opciones-de-subida';
import {
  QrDeCobro,
  QrDeCobroUseCases,
} from '../../application/use-cases/qr-de-cobro.use-cases';

export interface QrDeCobroRespuesta {
  /** Ruta publica de la imagen (`/uploads/sistema/<uuid>.png`) o `null`. */
  readonly qrUrl: string | null;
  readonly actualizadoEn: string | null;
}

const aRespuesta = (qr: QrDeCobro): QrDeCobroRespuesta => ({
  qrUrl: qr.qrUrl,
  actualizadoEn: qr.actualizadoEn?.toISOString() ?? null,
});

/**
 * Configuracion global de la clinica. Hoy, el QR de cobro del adelanto.
 *
 *   GET  /configuracion/qr   @Publico: lo pinta el portal en el paso de pago
 *   POST /configuracion/qr   RECEPCIONISTA + SUPERADMIN + CSRF, multipart
 */
@Controller('configuracion')
export class ConfiguracionController {
  constructor(private readonly qr: QrDeCobroUseCases) {}

  @Get('qr')
  @Publico()
  @HttpCode(HttpStatus.OK)
  async obtenerQr(): Promise<QrDeCobroRespuesta> {
    return aRespuesta(await this.qr.obtener());
  }

  /**
   * Sustituye el QR. MISMA SUBIDA QUE EL CMS DEL PORTAL: memoria, 2 MiB, campo
   * `imagen`, PNG/JPEG/WebP verificados por firma.
   */
  @Post('qr')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.RECEPCIONISTA, RolUsuario.SUPERADMIN)
  @UseInterceptors(FileInterceptor('imagen', OPCIONES_DE_SUBIDA))
  async reemplazarQr(
    @UploadedFile() archivo: Express.Multer.File | undefined,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<QrDeCobroRespuesta> {
    if (archivo === undefined || archivo.buffer === undefined) {
      throw new BadRequestException(
        'Adjunte la imagen en el campo «imagen» del formulario',
      );
    }

    const qr = await this.qr.reemplazar(archivo.buffer, {
      usuarioId: usuario.id,
      rol: usuario.rol,
    });

    return aRespuesta(qr);
  }
}
