import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  AvisoDeCita,
  NotificadorPort,
  tieneCorreo,
} from '../../../shared/domain/ports/notificador.port';
import { AvisosEnAppService } from '../application/avisos-en-app.service';
import {
  COLA_DE_CORREOS,
  ColaDeCorreosPort,
} from '../domain/ports/cola-de-correos.port';

/**
 * La implementacion del puerto que usan citas y reprogramaciones: escribe el
 * aviso en la cola de correos, lo publica en la campanita y nunca lanza (ver
 * `NotificadorPort`).
 *
 * Las dos salidas son INDEPENDIENTES: si falla la campanita, el correo ya esta
 * encolado; si falla la cola, la campanita igual avisa a quien esta conectado.
 */
@Injectable()
export class NotificadorEnCola implements NotificadorPort {
  private readonly logger = new Logger(NotificadorEnCola.name);

  constructor(
    @Inject(COLA_DE_CORREOS) private readonly cola: ColaDeCorreosPort,
    private readonly enApp: AvisosEnAppService,
  ) {}

  async encolar(aviso: AvisoDeCita): Promise<void> {
    try {
      // Solo los que tienen plantilla; el resto es solo de la campanita.
      if (tieneCorreo(aviso.tipo)) {
        await this.cola.encolar(aviso.tipo, aviso.citaId);
      }
    } catch (error) {
      this.logger.error(
        `No se pudo encolar el aviso ${aviso.tipo} de la cita ${aviso.citaId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    try {
      await this.enApp.publicar(aviso);
    } catch (error) {
      this.logger.error(
        `No se pudo publicar en vivo el aviso ${aviso.tipo} de la cita ${aviso.citaId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
