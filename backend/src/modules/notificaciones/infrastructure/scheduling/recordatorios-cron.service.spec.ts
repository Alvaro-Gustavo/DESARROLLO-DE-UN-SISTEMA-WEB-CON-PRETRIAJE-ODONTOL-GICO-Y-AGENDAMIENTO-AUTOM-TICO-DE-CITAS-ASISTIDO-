import { CronExpression } from '@nestjs/schedule';

import { EncolarRecordatoriosUseCase } from '../../application/encolar-recordatorios.use-case';
import { RecordatoriosCronService } from './recordatorios-cron.service';

/*
  QUE SE PRUEBA: la programacion declarada (08:00, zona de La Paz) y que un
  fallo del caso de uso no escapa del cron.
*/

describe('RecordatoriosCronService', () => {
  it('esta programado a las 08:00 en la zona de la clinica, no en la del servidor', () => {
    const opciones = Reflect.getMetadata(
      'SCHEDULE_CRON_OPTIONS',
      RecordatoriosCronService.prototype.encolarRecordatorios,
    ) as { cronTime: string; timeZone: string; name: string };

    expect(opciones.cronTime).toBe(CronExpression.EVERY_DAY_AT_8AM);
    expect(opciones.timeZone).toBe('America/La_Paz');
    expect(opciones.name).toBe('recordatorios-de-citas');
  });

  it('delega en el caso de uso', async () => {
    const ejecutar = jest.fn().mockResolvedValue({ dia: '2026-10-13', encolados: 2 });
    const cron = new RecordatoriosCronService({
      ejecutar,
    } as unknown as EncolarRecordatoriosUseCase);

    await cron.encolarRecordatorios();

    expect(ejecutar).toHaveBeenCalledTimes(1);
  });

  it('si el caso de uso falla, registra y no lanza', async () => {
    const cron = new RecordatoriosCronService({
      ejecutar: jest.fn().mockRejectedValue(new Error('base caida')),
    } as unknown as EncolarRecordatoriosUseCase);
    jest.spyOn(cron['logger'], 'error').mockImplementation(() => undefined);

    await expect(cron.encolarRecordatorios()).resolves.toBeUndefined();
  });
});
