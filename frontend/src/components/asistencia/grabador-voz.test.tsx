import { act, fireEvent, render, screen } from '@testing-library/react';

import { GrabadorVoz } from './grabador-voz';
import { DURACION_MAXIMA_SEGUNDOS } from '@/lib/voz/grabacion';

/*
  QUE SE PRUEBA: lo que el odontologo vive con el microfono. Que la grabacion
  llega entera a quien la espera, que descartar no envia nada, que un permiso
  denegado se explica, y —sobre todo— que EL MICROFONO SE APAGA en cada salida
  posible. Esa ultima propiedad no la ve ninguna otra prueba y es la que mas
  confianza cuesta si falla: el indicador rojo del navegador encendido con la
  consulta terminada.

  `MediaRecorder` y `getUserMedia` no existen en jsdom, asi que se sustituyen por
  dobles minimos que se comportan como el navegador en lo que aqui importa: el
  `stop()` emite el ultimo trozo y despues `onstop`.
*/

class PistaFalsa {
  detenida = false;
  stop(): void {
    this.detenida = true;
  }
}

let pista: PistaFalsa;

class GrabadoraFalsa {
  static isTypeSupported = (mime: string): boolean =>
    mime === 'audio/webm;codecs=opus';

  state: 'inactive' | 'recording' = 'inactive';
  readonly mimeType: string;
  ondataavailable: ((evento: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;

  constructor(_flujo: unknown, opciones?: { mimeType?: string }) {
    this.mimeType = opciones?.mimeType ?? '';
  }

  start(): void {
    this.state = 'recording';
  }

  stop(): void {
    this.state = 'inactive';
    this.ondataavailable?.({
      data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3])]),
    });
    this.onstop?.();
  }
}

const getUserMedia = jest.fn();

function instalarNavegadorQueGraba(): void {
  pista = new PistaFalsa();
  getUserMedia.mockResolvedValue({ getTracks: () => [pista] });
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  });
  (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder =
    GrabadoraFalsa;
}

const pintar = (transcribiendo = false) => {
  const onGrabacionLista = jest.fn();
  const resultado = render(
    <GrabadorVoz
      onGrabacionLista={onGrabacionLista}
      transcribiendo={transcribiendo}
    />,
  );
  return { ...resultado, onGrabacionLista };
};

async function empezarAGrabar(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /dictar por voz/i }));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  instalarNavegadorQueGraba();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('Grabacion', () => {
  it('pide el microfono y muestra que esta grabando', async () => {
    pintar();

    await empezarAGrabar();

    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(screen.getByRole('status')).toHaveTextContent(/grabando 0:00 de 3:00/i);
    expect(
      screen.getByRole('button', { name: /detener y transcribir/i }),
    ).toBeInTheDocument();
  });

  it('al detener entrega la grabacion con el formato pedido y apaga el microfono', async () => {
    const { onGrabacionLista } = pintar();
    await empezarAGrabar();

    fireEvent.click(screen.getByRole('button', { name: /detener y transcribir/i }));

    expect(onGrabacionLista).toHaveBeenCalledTimes(1);
    const grabacion = onGrabacionLista.mock.calls[0][0] as Blob;
    expect(grabacion.type).toBe('audio/webm;codecs=opus');
    expect(grabacion.size).toBeGreaterThan(0);
    expect(pista.detenida).toBe(true);
  });

  it('descartar NO envia nada, y tambien apaga el microfono', async () => {
    const { onGrabacionLista } = pintar();
    await empezarAGrabar();

    fireEvent.click(screen.getByRole('button', { name: /descartar/i }));

    expect(onGrabacionLista).not.toHaveBeenCalled();
    expect(pista.detenida).toBe(true);
    expect(
      screen.getByRole('button', { name: /dictar por voz/i }),
    ).toBeInTheDocument();
  });

  it('al llegar a 3 minutos se detiene y SE ENVIA, no se pierde', async () => {
    jest.useFakeTimers();
    const { onGrabacionLista } = pintar();
    await empezarAGrabar();

    await act(async () => {
      jest.advanceTimersByTime(DURACION_MAXIMA_SEGUNDOS * 1000 + 500);
    });

    expect(onGrabacionLista).toHaveBeenCalledTimes(1);
    expect(pista.detenida).toBe(true);
  });

  it('cerrar la pantalla a mitad descarta la grabacion y apaga el microfono', async () => {
    const { onGrabacionLista, unmount } = pintar();
    await empezarAGrabar();

    unmount();

    expect(onGrabacionLista).not.toHaveBeenCalled();
    expect(pista.detenida).toBe(true);
  });
});

describe('Cuando no se puede grabar', () => {
  it('un permiso denegado se explica y deja volver a intentarlo', async () => {
    getUserMedia.mockRejectedValue(
      new DOMException('Permission denied', 'NotAllowedError'),
    );
    pintar();

    await empezarAGrabar();

    expect(screen.getByRole('alert')).toHaveTextContent(/permiso para usar el microfono/i);
    expect(screen.getByRole('button', { name: /dictar por voz/i })).toBeEnabled();
  });

  it('sin microfono conectado lo dice con esas palabras', async () => {
    getUserMedia.mockRejectedValue(
      new DOMException('Requested device not found', 'NotFoundError'),
    );
    pintar();

    await empezarAGrabar();

    expect(screen.getByRole('alert')).toHaveTextContent(/ningun microfono/i);
  });

  it('un navegador sin MediaRecorder ofrece escribir, no un boton que falla', () => {
    delete (globalThis as unknown as { MediaRecorder?: unknown }).MediaRecorder;

    pintar();

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText(/no permite grabar audio/i)).toBeInTheDocument();
  });
});

it('mientras se transcribe la grabacion anterior no se puede empezar otra', () => {
  pintar(true);

  const boton = screen.getByRole('button', { name: /transcribiendo/i });
  expect(boton).toBeDisabled();
});
