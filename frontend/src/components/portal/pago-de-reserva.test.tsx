import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { CitaRespuesta } from '@/types/api';

import { PagoDeReserva } from './pago-de-reserva';

/*
  QUE SE PRUEBA: una reserva vigente se puede pagar DESPUES de reservarla
  (antes la tarjeta del QR solo existia en el resultado de la reserva), y el
  paciente puede avisar a recepcion de que ya pago.

  `jest.mock` con ruta RELATIVA: next/jest resuelve `@/` al compilar.
*/

jest.mock('../../lib/api/pagos', () => ({ avisarPagoDeReserva: jest.fn() }));
jest.mock('../../lib/api/reservas', () => ({ listarTratamientosOfertables: jest.fn() }));
jest.mock('./tarjeta-de-pago', () => ({
  TarjetaDePago: ({ adelanto }: { adelanto: string }) => <p>Adelanto {adelanto}</p>,
}));

/* eslint-disable @typescript-eslint/no-require-imports */
const pagos = require('../../lib/api/pagos') as { avisarPagoDeReserva: jest.Mock };
const reservas = require('../../lib/api/reservas') as {
  listarTratamientosOfertables: jest.Mock;
};
/* eslint-enable @typescript-eslint/no-require-imports */

const cita = (extra: Partial<CitaRespuesta> = {}): CitaRespuesta =>
  ({
    id: 'cita-1',
    pacienteId: 'p1',
    doctorId: 'd1',
    tipoTratamientoId: 't1',
    fechaHoraInicio: '2030-01-10T15:00:00.000Z',
    fechaHoraFin: '2030-01-10T15:30:00.000Z',
    duracionMinutos: 30,
    estado: 'RESERVADA',
    transicionesPermitidas: [],
    ocupaAgenda: true,
    reservaExpiraEn: new Date(Date.now() + 6 * 3_600_000).toISOString(),
    ...extra,
  }) as CitaRespuesta;

const montar = (c: CitaRespuesta) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PagoDeReserva cita={c} />
    </QueryClientProvider>,
  );

describe('PagoDeReserva', () => {
  beforeEach(() => {
    pagos.avisarPagoDeReserva.mockReset().mockResolvedValue(undefined);
    reservas.listarTratamientosOfertables.mockReset().mockResolvedValue({
      items: [{ id: 't1', nombre: 'Limpieza', precioBase: '150.00' }],
    });
  });

  it('una reserva vigente muestra el importe del 30% al pulsar «Pagar adelanto»', async () => {
    montar(cita());

    fireEvent.click(screen.getByRole('button', { name: /Pagar adelanto/ }));

    expect(await screen.findByText('Adelanto 45.00')).toBeInTheDocument();
  });

  it('«Ya pague» avisa a recepcion y lo confirma en pantalla', async () => {
    montar(cita());

    fireEvent.click(screen.getByRole('button', { name: /Ya pague/ }));

    await waitFor(() => expect(pagos.avisarPagoDeReserva).toHaveBeenCalledWith('cita-1'));
    expect(await screen.findByText(/Aviso enviado/)).toBeInTheDocument();
  });

  it.each([
    ['una cita ya pagada', { estado: 'AGENDADA' as const }],
    ['una reserva vencida', { reservaExpiraEn: new Date(Date.now() - 60_000).toISOString() }],
  ])('%s no muestra nada que pagar', (_caso, extra) => {
    const { container } = montar(cita(extra));

    expect(container).toBeEmptyDOMElement();
  });
});
