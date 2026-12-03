import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { claves } from '@/lib/query/claves';

import { DialogoQrDeCobro } from './dialogo-qr-de-cobro';

/*
  QUE SE PRUEBA: que recepcion ve el QR que tienen delante los pacientes antes
  de cambiarlo, y que elegir un archivo no cambia nada hasta pulsar «Guardar».

  `jest.mock` con ruta RELATIVA: next/jest resuelve `@/` al compilar y el mock
  por alias no se aplicaria.
*/

jest.mock('../../lib/api/configuracion', () => ({
  obtenerQrDeCobro: jest.fn(),
  subirQrDeCobro: jest.fn(),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const api = require('../../lib/api/configuracion') as {
  subirQrDeCobro: jest.Mock;
};

const ACTIVO = '/uploads/sistema/0b5c1f2e-0000-4000-8000-000000000001.png';
const NUEVO = '/uploads/sistema/0b5c1f2e-0000-4000-8000-000000000002.png';

function montar(qrUrl: string | null) {
  const cliente = new QueryClient();
  cliente.setQueryData(claves.qrDeCobro(), {
    qrUrl,
    actualizadoEn: qrUrl === null ? null : '2026-10-09T12:00:00.000Z',
  });
  render(
    <QueryClientProvider client={cliente}>
      <DialogoQrDeCobro abierto onCambioApertura={() => undefined} />
    </QueryClientProvider>,
  );
}

const elegirArchivo = (archivo: File): void => {
  const entrada = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  fireEvent.change(entrada, { target: { files: [archivo] } });
};

describe('DialogoQrDeCobro', () => {
  beforeEach(() => api.subirQrDeCobro.mockReset());

  it('muestra el QR activo que ven los pacientes', () => {
    montar(ACTIVO);

    expect(
      screen.getByAltText('QR de cobro que ven los pacientes').getAttribute('src'),
    ).toBe(ACTIVO);
  });

  it('sin QR, lo dice y no hay imagen activa', () => {
    montar(null);

    expect(screen.getByText(/Todavia no hay QR/)).toBeInTheDocument();
    expect(screen.queryByAltText('QR de cobro que ven los pacientes')).toBeNull();
  });

  it('Guardar no hace nada hasta elegir; al guardar sube el archivo y el activo pasa a ser el nuevo', async () => {
    api.subirQrDeCobro.mockResolvedValue({
      qrUrl: NUEVO,
      actualizadoEn: '2026-10-09T13:00:00.000Z',
    });
    montar(ACTIVO);

    const guardar = screen.getByRole('button', { name: 'Guardar QR' });
    expect(guardar).toBeDisabled();

    const archivo = new File([new Uint8Array(128)], 'qr.png', {
      type: 'image/png',
    });
    elegirArchivo(archivo);

    await waitFor(() => expect(guardar).toBeEnabled());
    expect(screen.getByText(/todos los pacientes pagaran/)).toBeInTheDocument();
    expect(api.subirQrDeCobro).not.toHaveBeenCalled();

    fireEvent.click(guardar);

    await waitFor(() =>
      expect(
        screen
          .getByAltText('QR de cobro que ven los pacientes')
          .getAttribute('src'),
      ).toBe(NUEVO),
    );
    expect(api.subirQrDeCobro).toHaveBeenCalledWith(archivo);
  });
});
