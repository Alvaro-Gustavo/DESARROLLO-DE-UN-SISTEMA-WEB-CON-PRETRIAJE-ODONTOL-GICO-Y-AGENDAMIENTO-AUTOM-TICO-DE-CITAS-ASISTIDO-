import {
  ColaDeCorreosPort,
  CorreoPendiente,
  DatosDeAviso,
} from '../domain/ports/cola-de-correos.port';
import { TransporteDeCorreoPort } from '../domain/ports/transporte-de-correo.port';
import {
  DespachadorDeCorreos,
  INTENTOS_MAXIMOS,
} from './despachador-de-correos.service';
import { NotificacionesEmailService } from './notificaciones-email.service';

/*
  QUE SE PRUEBA: el despachador de la cola. El transporte es un MOCK —no se
  envia nada real— y la cola es un doble en memoria.
*/

const AHORA = new Date('2030-03-01T12:00:00.000Z');

const pendiente = (intentos = 0): CorreoPendiente => ({
  id: 'n-1',
  tipo: 'PAGO_CONFIRMADO',
  citaId: 'c-1',
  destinatarioId: 'u-1',
  emailDestino: 'lucia@correo.test',
  intentos,
});

const DATOS: DatosDeAviso = {
  destino: { email: 'lucia@correo.test', nombre: 'Lucia' },
  pacienteNombre: 'Lucia',
  profesional: 'Dra. Ana Quiroga',
  tratamiento: 'Endodoncia',
  inicio: new Date('2030-03-04T14:00:00.000Z'),
  fin: new Date('2030-03-04T15:00:00.000Z'),
  reservaExpiraEn: null,
  adelanto: '180.00',
  qrArchivo: null,
};

function montar(opciones: {
  pendientes?: CorreoPendiente[];
  datos?: DatosDeAviso | null;
  configurado?: boolean;
}) {
  const transporte: jest.Mocked<TransporteDeCorreoPort> = {
    configurado: opciones.configurado ?? true,
    enviar: jest.fn().mockResolvedValue(undefined),
  };
  const cola: jest.Mocked<ColaDeCorreosPort> = {
    encolar: jest.fn(),
    encolarRecordatorios: jest.fn(),
    pendientes: jest.fn().mockResolvedValue(opciones.pendientes ?? [pendiente()]),
    datosDe: jest
      .fn()
      .mockResolvedValue(opciones.datos === undefined ? DATOS : opciones.datos),
    marcarEnviado: jest.fn().mockResolvedValue(undefined),
    marcarFallo: jest.fn().mockResolvedValue(undefined),
  };
  const despachador = new DespachadorDeCorreos(
    cola,
    transporte,
    new NotificacionesEmailService(transporte, null),
    { ahora: () => AHORA },
  );
  return { despachador, cola, transporte };
}

describe('DespachadorDeCorreos', () => {
  it('envia el pendiente por el transporte y lo marca ENVIADO', async () => {
    const { despachador, cola, transporte } = montar({});

    await expect(despachador.procesarPendientes()).resolves.toBe(1);

    expect(transporte.enviar).toHaveBeenCalledTimes(1);
    expect(transporte.enviar.mock.calls[0][0].asunto).toBe('Cita Confirmada');
    expect(cola.marcarEnviado).toHaveBeenCalledWith('n-1', AHORA);
  });

  it('sin SMTP configurado ni siquiera lee la cola', async () => {
    const { despachador, cola, transporte } = montar({ configurado: false });

    await despachador.procesarPendientes();

    expect(cola.pendientes).not.toHaveBeenCalled();
    expect(transporte.enviar).not.toHaveBeenCalled();
  });

  it('un fallo del SMTP reprograma el reintento con espera creciente', async () => {
    const { despachador, cola, transporte } = montar({
      pendientes: [pendiente(2)],
    });
    transporte.enviar.mockRejectedValue(new Error('SMTP 421'));

    await despachador.procesarPendientes();

    // Tercer intento: espera 2^(3-1) = 4 minutos.
    expect(cola.marcarFallo).toHaveBeenCalledWith(
      'n-1',
      'SMTP 421',
      new Date(AHORA.getTime() + 4 * 60_000),
    );
    expect(cola.marcarEnviado).not.toHaveBeenCalled();
  });

  it(`al agotar ${INTENTOS_MAXIMOS} intentos queda FALLIDO (sin reintento)`, async () => {
    const { despachador, cola, transporte } = montar({
      pendientes: [pendiente(INTENTOS_MAXIMOS - 1)],
    });
    transporte.enviar.mockRejectedValue(new Error('buzon inexistente'));

    await despachador.procesarPendientes();

    expect(cola.marcarFallo).toHaveBeenCalledWith('n-1', 'buzon inexistente', null);
  });

  it('una cita que ya no existe se marca fallida sin intentar enviar', async () => {
    const { despachador, cola, transporte } = montar({ datos: null });

    await despachador.procesarPendientes();

    expect(transporte.enviar).not.toHaveBeenCalled();
    expect(cola.marcarFallo).toHaveBeenCalledWith('n-1', 'Sin datos de la cita', null);
  });
});
