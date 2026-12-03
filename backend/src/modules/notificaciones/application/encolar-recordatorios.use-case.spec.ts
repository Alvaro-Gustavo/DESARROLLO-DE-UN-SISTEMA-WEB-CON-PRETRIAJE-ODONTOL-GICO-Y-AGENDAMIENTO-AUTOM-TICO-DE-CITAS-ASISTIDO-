import { ColaDeCorreosPort } from '../domain/ports/cola-de-correos.port';
import { EncolarRecordatoriosUseCase } from './encolar-recordatorios.use-case';

/*
  QUE SE PRUEBA: que «manana» es el dia siguiente EN LA PAZ (UTC-4) y que el
  rango que se pide a la cola es ese dia entero, de medianoche a medianoche
  local. La cola es un mock: aqui no hay base.
*/

function montar(ahora: string, encolados = 3) {
  const cola = {
    encolarRecordatorios: jest.fn().mockResolvedValue(encolados),
  } as unknown as jest.Mocked<ColaDeCorreosPort>;
  const reloj = { ahora: () => new Date(ahora) };

  return { cola, caso: new EncolarRecordatoriosUseCase(cola, reloj) };
}

describe('EncolarRecordatoriosUseCase', () => {
  it('a las 08:00 de La Paz pide las citas del dia siguiente, medianoche a medianoche local', async () => {
    // 2026-10-12 08:00 en La Paz.
    const { cola, caso } = montar('2026-10-12T12:00:00.000Z');

    const resultado = await caso.ejecutar();

    expect(cola.encolarRecordatorios).toHaveBeenCalledWith(
      new Date('2026-10-13T04:00:00.000Z'),
      new Date('2026-10-14T04:00:00.000Z'),
    );
    expect(resultado).toEqual({ dia: '2026-10-13', encolados: 3 });
  });

  it('a las 22:00 de La Paz (ya dia siguiente en UTC) no se salta un dia', async () => {
    // 2026-10-12 22:00 en La Paz = 2026-10-13 02:00 UTC.
    const { cola, caso } = montar('2026-10-13T02:00:00.000Z');

    const resultado = await caso.ejecutar();

    expect(resultado.dia).toBe('2026-10-13');
    expect(cola.encolarRecordatorios).toHaveBeenCalledWith(
      new Date('2026-10-13T04:00:00.000Z'),
      new Date('2026-10-14T04:00:00.000Z'),
    );
  });

  it('devuelve cuantos encolo la cola en esta pasada (0 si ya estaban)', async () => {
    const { caso } = montar('2026-10-12T12:00:00.000Z', 0);

    await expect(caso.ejecutar()).resolves.toMatchObject({ encolados: 0 });
  });
});
