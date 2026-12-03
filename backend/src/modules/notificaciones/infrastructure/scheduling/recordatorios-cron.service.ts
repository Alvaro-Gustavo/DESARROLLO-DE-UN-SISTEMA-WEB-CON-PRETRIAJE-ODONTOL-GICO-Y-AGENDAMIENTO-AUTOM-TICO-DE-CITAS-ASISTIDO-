import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { EncolarRecordatoriosUseCase } from '../../application/encolar-recordatorios.use-case';

/**
 * Planificador del recordatorio diario de citas (2026-10-12).
 *
 * ADAPTADOR DE ENTRADA, como `BarridoDeReservasScheduler`: el paso del tiempo
 * dispara el caso de uso igual que una peticion HTTP dispara un controlador.
 * El caso de uso no sabe que hay un cron, y las pruebas lo invocan sin esperar.
 *
 * A LAS 08:00 DE LA PAZ, no del servidor. Sin `timeZone`, el cron tomaria la
 * zona del proceso, y un servidor en UTC lo dispararia a las 04:00 locales: un
 * correo de madrugada. La expresion fija la hora; la zona, que sea la de la
 * clinica (RN-02, RNF-08).
 *
 * UNA VEZ AL DIA BASTA porque el caso de uso es idempotente: si el proceso
 * estaba caido a las 08:00, nadie recibe el recordatorio ese dia, pero si se
 * reinicia y la pasada se repite, nadie lo recibe dos veces. Lo segundo importa
 * mas que lo primero: un recordatorio de menos es un descuido, uno duplicado
 * parece un sistema roto.
 *
 * LOS ERRORES SE REGISTRAN Y SE TRAGAN, por la misma razon que en el barrido:
 * una excepcion que escapa de un `@Cron` no tiene a quien devolverse.
 */
@Injectable()
export class RecordatoriosCronService {
  private readonly logger = new Logger(RecordatoriosCronService.name);

  constructor(private readonly recordatorios: EncolarRecordatoriosUseCase) {}

  @Cron(CronExpression.EVERY_DAY_AT_8AM, {
    name: 'recordatorios-de-citas',
    timeZone: 'America/La_Paz',
  })
  async encolarRecordatorios(): Promise<void> {
    try {
      const { dia, encolados } = await this.recordatorios.ejecutar();
      this.logger.log(`Recordatorios del ${dia}: ${encolados} encolados`);
    } catch (error) {
      this.logger.error(
        'No se pudieron encolar los recordatorios de manana',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
