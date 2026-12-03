import { Global, Logger, Module } from '@nestjs/common';
import { CifradoClinicoModule } from '../../shared/infrastructure/cifrado-clinico.module';
import { ConfigService } from '@nestjs/config';

import { NOTIFICADOR_PORT } from '../../shared/domain/ports/notificador.port';
import { RELOJ } from '../../shared/domain/ports/reloj.port';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { RelojSistema } from '../../shared/infrastructure/services/reloj-sistema.service';
import { AuthModule } from '../auth/auth.module';
import { CanalDeAvisosEnVivo } from './application/canal-de-avisos-en-vivo.service';
import { DespachadorDeCorreos } from './application/despachador-de-correos.service';
import { EncolarRecordatoriosUseCase } from './application/encolar-recordatorios.use-case';
import {
  NotificacionesEmailService,
  URL_DEL_PORTAL,
} from './application/notificaciones-email.service';
import { AvisosEnAppService } from './application/avisos-en-app.service';
import { BANDEJA_DE_AVISOS } from './domain/ports/bandeja-de-avisos.port';
import { PrismaBandejaDeAvisosRepository } from './infrastructure/prisma-bandeja-de-avisos.repository';
import { COLA_DE_CORREOS } from './domain/ports/cola-de-correos.port';
import { CONTEXTO_DE_AVISO } from './domain/ports/contexto-de-aviso.port';
import {
  TRANSPORTE_DE_CORREO,
  TransporteDeCorreoPort,
} from './domain/ports/transporte-de-correo.port';
import { NotificadorEnCola } from './infrastructure/notificador-en-cola.adapter';
import { PrismaColaDeCorreosRepository } from './infrastructure/prisma-cola-de-correos.repository';
import { PrismaContextoDeAvisoRepository } from './infrastructure/prisma-contexto-de-aviso.repository';
import { RecordatoriosCronService } from './infrastructure/scheduling/recordatorios-cron.service';
import {
  TransporteNoConfigurado,
  TransporteSmtp,
} from './infrastructure/transportes';
import { NotificacionesController } from './presentation/notificaciones.controller';

/**
 * Correos transaccionales (2026-10-11), campanita en vivo y recordatorios
 * (2026-10-12).
 *
 * @Global COMO AuditoriaModule: lo consumen citas y reprogramaciones a traves
 * de `NOTIFICADOR_PORT`, sin importar este modulo ni saber que hay correo ni
 * campanita.
 *
 * Importa AuthModule solo por `TOKEN_SERVICE`: el stream se cierra cuando
 * caduca el access token con el que se abrio.
 */
@Global()
@Module({
  imports: [AuthModule, CifradoClinicoModule],
  controllers: [NotificacionesController],
  providers: [
    PrismaService,
    NotificacionesEmailService,
    DespachadorDeCorreos,
    EncolarRecordatoriosUseCase,
    RecordatoriosCronService,
    AvisosEnAppService,
    { provide: BANDEJA_DE_AVISOS, useClass: PrismaBandejaDeAvisosRepository },
    CanalDeAvisosEnVivo,
    { provide: RELOJ, useClass: RelojSistema },
    { provide: COLA_DE_CORREOS, useClass: PrismaColaDeCorreosRepository },
    { provide: CONTEXTO_DE_AVISO, useClass: PrismaContextoDeAvisoRepository },
    { provide: NOTIFICADOR_PORT, useClass: NotificadorEnCola },
    {
      provide: URL_DEL_PORTAL,
      inject: [ConfigService],
      useFactory: (config: ConfigService): string | null =>
        config.get<string>('URL_PUBLICA_FRONTEND')?.trim() || null,
    },
    {
      /*
        Elegido UNA vez al arrancar, como el proveedor de IA: sin SMTP_HOST el
        backend levanta igual y los avisos esperan en la cola.
      */
      provide: TRANSPORTE_DE_CORREO,
      inject: [ConfigService],
      useFactory: (config: ConfigService): TransporteDeCorreoPort => {
        const logger = new Logger('NotificacionesModule');
        const host = config.get<string>('SMTP_HOST')?.trim();

        if (host === undefined || host.length === 0) {
          logger.warn(
            'Sin SMTP_HOST: los correos se encolan en `notificaciones` pero no se envian',
          );
          return new TransporteNoConfigurado();
        }

        const seguro = config.get<string>('SMTP_SEGURO') === 'true';
        // Se registra el servidor, nunca el usuario ni la contrasena.
        logger.log(`Correo transaccional por SMTP en ${host}`);

        return new TransporteSmtp({
          host,
          // `SMTP_PORT=` vacio llega como 0 tras la conversion: puerto por defecto.
          puerto: Number(config.get('SMTP_PORT')) || (seguro ? 465 : 587),
          seguro,
          usuario: config.get<string>('SMTP_USUARIO')?.trim() || null,
          contrasena: config.get<string>('SMTP_CONTRASENA') ?? null,
          remitente:
            config.get<string>('CORREO_REMITENTE')?.trim() ||
            'Duodent <no-responder@duodent.local>',
        });
      },
    },
  ],
  exports: [NOTIFICADOR_PORT, NotificacionesEmailService, TRANSPORTE_DE_CORREO],
})
export class NotificacionesModule {}
