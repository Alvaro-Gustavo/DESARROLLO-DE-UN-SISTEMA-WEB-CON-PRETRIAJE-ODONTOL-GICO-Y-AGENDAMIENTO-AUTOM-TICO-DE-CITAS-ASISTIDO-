import { Module } from '@nestjs/common';

import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { CsrfGuard } from '../../shared/presentation/guards/csrf.guard';
import { ALMACEN_DE_IMAGENES } from '../servicios-portal/domain/ports/almacen-de-imagenes.port';
import { AlmacenDelQrDeCobro } from '../servicios-portal/infrastructure/almacenamiento/almacen-en-disco';
import { QrDeCobroUseCases } from './application/use-cases/qr-de-cobro.use-cases';
import { CONFIGURACION_REPOSITORY } from './domain/ports/configuracion.repository.port';
import { PrismaConfiguracionRepository } from './infrastructure/persistence/prisma-configuracion.repository';
import { ConfiguracionController } from './presentation/controllers/configuracion.controller';

/**
 * Configuracion global de la clinica (2026-10-09): el QR de cobro, que antes
 * era `NEXT_PUBLIC_QR_PAGO` incrustado en el build del frontend.
 *
 * La imagen usa el MISMO almacen y la misma verificacion por firma que el CMS
 * del portal, en su carpeta `uploads/sistema`; el middleware de
 * ServiciosPortalModule ya sirve todo `/uploads`. AUDITORIA_PORT llega del
 * AuditoriaModule global.
 */
@Module({
  controllers: [ConfiguracionController],
  providers: [
    QrDeCobroUseCases,
    PrismaService,
    CsrfGuard,
    {
      provide: CONFIGURACION_REPOSITORY,
      useClass: PrismaConfiguracionRepository,
    },
    { provide: ALMACEN_DE_IMAGENES, useClass: AlmacenDelQrDeCobro },
  ],
})
export class ConfiguracionModule {}
