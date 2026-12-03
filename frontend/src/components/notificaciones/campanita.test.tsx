import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';

import { Campanita } from './campanita';

/*
  QUE SE PRUEBA: la campanita con un EventSource FALSO, controlado desde la
  prueba. jsdom no trae EventSource, asi que aqui no hay red: cada prueba
  decide que llega por el stream y cuando se cae.

  `jest.mock` con ruta RELATIVA: next/jest resuelve `@/` al compilar.
*/

jest.mock('../../lib/sesion', () => ({ obtenerPerfil: jest.fn() }));
jest.mock('../../lib/http/cliente', () => ({
  api: { get: jest.fn(), post: jest.fn() },
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { api: clienteHttp } = require('../../lib/http/cliente') as {
  api: { get: jest.Mock; post: jest.Mock };
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const sesion = require('../../lib/sesion') as { obtenerPerfil: jest.Mock };

class EventSourceFalso {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static abiertas: EventSourceFalso[] = [];

  readyState = EventSourceFalso.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  cerrada = false;
  private readonly oyentes = new Map<
    string,
    (e: MessageEvent<string>) => void
  >();

  constructor(
    readonly url: string,
    readonly opciones?: EventSourceInit,
  ) {
    EventSourceFalso.abiertas.push(this);
  }

  addEventListener(tipo: string, oyente: (e: MessageEvent<string>) => void) {
    this.oyentes.set(tipo, oyente);
  }

  close() {
    this.cerrada = true;
    this.readyState = EventSourceFalso.CLOSED;
  }

  // --- desde la prueba ---
  abrir() {
    this.readyState = EventSourceFalso.OPEN;
    this.onopen?.();
  }

  emitir(tipo: string, datos: unknown) {
    this.oyentes.get(tipo)?.({
      data: JSON.stringify(datos),
    } as MessageEvent<string>);
  }

  rechazar() {
    this.readyState = EventSourceFalso.CLOSED;
    this.onerror?.();
  }
}

const aviso = (id: string, titulo = 'Tu cita ha sido confirmada') => ({
  id,
  tipo: 'PAGO_CONFIRMADO',
  titulo,
  mensaje: 'Endodoncia molar · mié 4 mar 10:00',
  citaId: 'c-1',
  creadoEn: '2030-03-01T14:05:00.000Z',
});

const ultima = () =>
  EventSourceFalso.abiertas[EventSourceFalso.abiertas.length - 1];

describe('Campanita', () => {
  it('recepción conserva el aviso sin leer hasta abrir su tarea y enlaza al pago de esa cita', () => {
    render(<Campanita recepcion />);
    act(() =>
      ultima().emitir('aviso', {
        ...aviso('aviso-123'),
        tipo: 'PAGO_DECLARADO',
        titulo: 'El paciente indica que ya pagó el adelanto',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Notificaciones/ }));
    expect(screen.getByTestId('punto-sin-leer')).toHaveTextContent('1');
    const enlace = screen.getByRole('link', { name: /Validar pago/ });
    expect(enlace).toHaveAttribute(
      'href',
      '/recepcion/agenda?cita=c-1&accion=validar',
    );
    enlace.addEventListener('click', (evento) => evento.preventDefault());
    fireEvent.click(enlace);
    expect(clienteHttp.post).toHaveBeenCalledWith(
      '/notificaciones/aviso-123/leida',
    );
    expect(screen.queryByTestId('punto-sin-leer')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Avisos recientes' }),
    ).not.toBeInTheDocument();
  });
  it('abre la ficha del aviso de pago verificado por su citaId y cierra la bandeja', () => {
    const abrir = jest.fn();
    const actualizar = jest.fn();
    render(
      <Campanita onAbrirConfirmacion={abrir} onPagoVerificado={actualizar} />,
    );
    act(() =>
      ultima().emitir(
        'aviso',
        aviso('pago-1', 'Pago verificado: su cita está asegurada'),
      ),
    );
    expect(actualizar).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Notificaciones/ }));
    fireEvent.click(
      screen.getByRole('button', {
        name: /Pago verificado: su cita está asegurada/,
      }),
    );
    expect(abrir).toHaveBeenCalledWith('c-1');
    expect(
      screen.queryByRole('region', { name: 'Avisos recientes' }),
    ).not.toBeInTheDocument();
    expect(actualizar).toHaveBeenCalledTimes(1);
  });
  beforeEach(() => {
    EventSourceFalso.abiertas = [];
    Object.assign(globalThis, { EventSource: EventSourceFalso });
    sesion.obtenerPerfil.mockReset();
    // Por defecto la bandeja del servidor esta vacia.
    clienteHttp.get.mockReset().mockResolvedValue({ avisos: [], noLeidos: 0 });
    clienteHttp.post.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    delete (globalThis as { EventSource?: unknown }).EventSource;
    jest.useRealTimers();
  });

  it('abre el stream del backend con las cookies de sesion, sin token en la URL', () => {
    render(<Campanita />);

    expect(ultima().url).toBe('/notificaciones/stream');
    expect(ultima().opciones).toEqual({ withCredentials: true });
  });

  it('al conectar trae la bandeja guardada: los avisos llegados sin la pantalla abierta', async () => {
    clienteHttp.get.mockResolvedValue({
      avisos: [
        {
          ...aviso('guardado-1', 'Nueva reserva pendiente de pago'),
          leido: false,
        },
      ],
      noLeidos: 1,
    });
    render(<Campanita />);

    act(() => {
      ultima().abrir();
    });

    expect(await screen.findByTestId('punto-sin-leer')).toHaveTextContent('1');
    expect(clienteHttp.get).toHaveBeenCalledWith('/notificaciones');
  });

  it('abrir la campanita marca todo como leido TAMBIEN en el servidor', async () => {
    render(<Campanita />);
    act(() => {
      ultima().emitir('aviso', aviso('a-1'));
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Notificaciones, 1 sin leer' }),
    );

    await waitFor(() =>
      expect(clienteHttp.post).toHaveBeenCalledWith('/notificaciones/leidas'),
    );
  });

  it('sin avisos no hay punto rojo', () => {
    render(<Campanita />);

    expect(screen.queryByTestId('punto-sin-leer')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Notificaciones' }),
    ).toBeInTheDocument();
  });

  it('un aviso nuevo enciende el punto rojo con la cuenta y se anuncia', () => {
    render(<Campanita />);

    act(() => {
      ultima().abrir();
      ultima().emitir('aviso', aviso('a-1'));
      ultima().emitir('aviso', aviso('a-2', 'Tu reprogramación fue aprobada'));
    });

    expect(screen.getByTestId('punto-sin-leer')).toHaveTextContent('2');
    expect(
      screen.getByRole('button', { name: 'Notificaciones, 2 sin leer' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Tu reprogramación fue aprobada\./),
    ).toBeInTheDocument();
  });

  it('el mismo aviso repetido (mismo id) no suma dos veces', () => {
    render(<Campanita />);

    act(() => {
      ultima().emitir('aviso', aviso('a-1'));
      ultima().emitir('aviso', aviso('a-1'));
    });

    expect(screen.getByTestId('punto-sin-leer')).toHaveTextContent('1');
  });

  it('ignora lo que no es un aviso (latidos, JSON ajeno)', () => {
    render(<Campanita />);

    act(() => {
      ultima().emitir('aviso', { hola: 'mundo' });
    });

    expect(screen.queryByTestId('punto-sin-leer')).not.toBeInTheDocument();
  });

  it('al hacer clic despliega la lista, la da por leida y Escape la cierra', () => {
    render(<Campanita />);
    act(() => {
      ultima().emitir('aviso', aviso('a-1'));
    });

    fireEvent.click(screen.getByRole('button', { name: /Notificaciones/ }));

    const lista = screen.getByRole('region', { name: 'Avisos recientes' });
    expect(lista).toHaveTextContent('Tu cita ha sido confirmada');
    expect(lista).toHaveTextContent('Endodoncia molar');
    expect(screen.queryByTestId('punto-sin-leer')).not.toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(
      screen.queryByRole('region', { name: 'Avisos recientes' }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Notificaciones' }),
    ).toHaveFocus();
  });

  it('el odontólogo conserva el aviso sin leer hasta abrir el antecedente de esa cita', () => {
    render(<Campanita odontologo />);
    act(() => {
      ultima().emitir('aviso', {
        ...aviso('pretriaje-1'),
        tipo: 'PRETRIAJE_ADJUNTO',
        titulo: 'Pretriaje de urgencia alta',
        citaId: 'cita-odontologo',
      });
    });
    fireEvent.click(screen.getByRole('button', { name: /Notificaciones/ }));
    expect(screen.getByTestId('punto-sin-leer')).toBeInTheDocument();
    const enlace = screen.getByRole('link', {
      name: /Ver antecedente en agenda/,
    });
    expect(enlace).toHaveAttribute(
      'href',
      '/odontologo/agenda?cita=cita-odontologo&antecedente=1',
    );
    enlace.addEventListener('click', (e) => e.preventDefault());
    fireEvent.click(enlace);
    expect(clienteHttp.post).toHaveBeenCalledWith(
      '/notificaciones/pretriaje-1/leida',
    );
    expect(
      screen.queryByRole('region', { name: 'Avisos recientes' }),
    ).not.toBeInTheDocument();
  });

  it('abierta y sin avisos, lo dice', () => {
    render(<Campanita />);

    fireEvent.click(screen.getByRole('button', { name: 'Notificaciones' }));

    expect(
      screen.getByRole('region', { name: 'Avisos recientes' }),
    ).toHaveTextContent('Sin avisos por ahora');
  });

  it('si el servidor rechaza la reconexion (token caducado), renueva la sesion y reabre', async () => {
    jest.useFakeTimers();
    sesion.obtenerPerfil.mockResolvedValue({ rol: 'PACIENTE' });
    render(<Campanita />);
    const primera = ultima();

    act(() => primera.rechazar());
    expect(primera.cerrada).toBe(true);
    expect(EventSourceFalso.abiertas).toHaveLength(1);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(5_000);
    });

    expect(sesion.obtenerPerfil).toHaveBeenCalledTimes(1);
    expect(EventSourceFalso.abiertas).toHaveLength(2);
    expect(ultima()).not.toBe(primera);
  });

  it('al desmontar cierra la conexion', () => {
    const { unmount } = render(<Campanita />);
    const fuente = ultima();

    unmount();

    expect(fuente.cerrada).toBe(true);
  });

  it('sin EventSource (navegador antiguo) pinta la campana igual y no falla', () => {
    delete (globalThis as { EventSource?: unknown }).EventSource;

    render(<Campanita />);

    expect(
      screen.getByRole('button', { name: 'Notificaciones' }),
    ).toBeInTheDocument();
  });
});
