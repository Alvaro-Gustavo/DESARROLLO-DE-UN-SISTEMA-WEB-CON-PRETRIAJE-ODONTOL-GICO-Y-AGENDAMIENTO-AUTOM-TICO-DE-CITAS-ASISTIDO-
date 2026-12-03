import { AvisosEnAppService } from '../application/avisos-en-app.service';
import { ColaDeCorreosPort } from '../domain/ports/cola-de-correos.port';
import { NotificadorEnCola } from './notificador-en-cola.adapter';

/*
  QUE SE PRUEBA: el adaptador hace las dos cosas —encola el correo y publica en
  la campanita—, cada una aunque la otra falle, y nunca lanza.
*/

function montar(opciones: { colaFalla?: boolean; enVivoFalla?: boolean } = {}) {
  const cola = {
    encolar: opciones.colaFalla
      ? jest.fn().mockRejectedValue(new Error('base caida'))
      : jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<ColaDeCorreosPort>;
  const enVivo = {
    publicar: opciones.enVivoFalla
      ? jest.fn().mockRejectedValue(new Error('sin contexto'))
      : jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<AvisosEnAppService>;
  const notificador = new NotificadorEnCola(cola, enVivo);
  jest.spyOn(notificador['logger'], 'error').mockImplementation(() => undefined);

  return { cola, enVivo, notificador };
}

const AVISO = { tipo: 'PAGO_CONFIRMADO', citaId: 'c-1' } as const;

describe('NotificadorEnCola', () => {
  it('encola el correo y publica el aviso en vivo', async () => {
    const { cola, enVivo, notificador } = montar();

    await notificador.encolar(AVISO);

    expect(cola.encolar).toHaveBeenCalledWith('PAGO_CONFIRMADO', 'c-1');
    expect(enVivo.publicar).toHaveBeenCalledWith(AVISO);
  });

  it('si la cola falla, la campanita avisa igual y no lanza', async () => {
    const { enVivo, notificador } = montar({ colaFalla: true });

    await expect(notificador.encolar(AVISO)).resolves.toBeUndefined();
    expect(enVivo.publicar).toHaveBeenCalled();
  });

  it('si la campanita falla, el correo ya esta encolado y no lanza', async () => {
    const { cola, notificador } = montar({ enVivoFalla: true });

    await expect(notificador.encolar(AVISO)).resolves.toBeUndefined();
    expect(cola.encolar).toHaveBeenCalled();
  });

  it('un aviso solo de la app (cambio de estado) no encola correo', async () => {
    const { cola, enVivo, notificador } = montar();
    const confirmada = { tipo: 'CITA_CONFIRMADA', citaId: 'c-2' } as const;

    await notificador.encolar(confirmada);

    expect(cola.encolar).not.toHaveBeenCalled();
    expect(enVivo.publicar).toHaveBeenCalledWith(confirmada);
  });
});
