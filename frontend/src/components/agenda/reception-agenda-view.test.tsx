import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { ReceptionAgendaView } from './reception-agenda-view';
import { aClaveDeDia } from '@/lib/fecha';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => new URLSearchParams('cita=cita-prueba&accion=validar'),
}));
jest.mock('../../lib/query/use-agenda', () => ({
  useDoctores: () => ({
    data: {
      items: [
        {
          id: 'd1',
          nombrePublico: 'Dra. Prueba',
          especialidad: 'ENDODONCIA',
          numeroColegiatura: 'COL-1',
        },
      ],
    },
    isPending: false,
  }),
}));
jest.mock('../../lib/api/reservas', () => ({
  obtenerMiCita: () =>
    Promise.resolve({
      id: 'cita-prueba',
      doctorId: 'd1',
      estado: 'RESERVADA',
      fechaHoraInicio: '2030-12-15T14:00:00.000Z',
    }),
}));
jest.mock('../../lib/api/recepcion-presencial', () => ({
  listarCitasRecepcion: () => Promise.resolve([]),
  especialidadLegible: (s: string) => s,
}));
jest.mock('./detalle-reserva-modal', () => ({
  DetalleReservaModal: ({ id, accion }: { id: string; accion: string }) => (
    <div role="dialog">
      Reserva {id}: {accion}
    </div>
  ),
}));

it('al recibir el ID del aviso cambia la fecha y abre directamente la validación', async () => {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ReceptionAgendaView />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('dialog')).toHaveTextContent(
    'cita-prueba: validar',
  );
  await waitFor(() =>
    expect(screen.getByLabelText('Fecha de la agenda')).toHaveValue(
      aClaveDeDia(new Date('2030-12-15T14:00:00.000Z')),
    ),
  );
  expect(
    screen.getByRole('complementary', { name: 'Pendientes de atención' }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/Triaje orientativo/)).not.toBeInTheDocument();
});
