import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DetalleReservaModal } from './detalle-reserva-modal';
import { obtenerMiCita } from '@/lib/api/reservas';
import { confirmarPagoDeReserva } from '@/lib/api/pagos';
import { mantenerPagoPendiente } from '@/lib/api/recepcion-presencial';
import type { CitaRespuesta } from '@/types/api';

jest.mock('../../lib/api/reservas', () => ({ obtenerMiCita: jest.fn() }));
jest.mock('../../lib/api/pagos', () => ({
  confirmarPagoDeReserva: jest.fn(),
  nuevaClaveDeIdempotencia: () => 'clave-estable',
}));
jest.mock('../../lib/api/recepcion-presencial', () => ({
  mantenerPagoPendiente: jest.fn(),
}));

const reserva: CitaRespuesta = {
  id: 'c1',
  pacienteId: 'p1',
  doctorId: 'd1',
  tipoTratamientoId: 't1',
  estado: 'RESERVADA',
  fechaHoraInicio: '2030-01-10T14:00:00.000Z',
  fechaHoraFin: '2030-01-10T14:45:00.000Z',
  duracionMinutos: 45,
  ocupaAgenda: true,
  creadoPor: 'recepcion-1',
  creadoEn: '2030-01-08T14:00:00.000Z',
  reservaExpiraEn: '2030-01-09T14:00:00.000Z',
  transicionesPermitidas: ['CANCELADA'],
  recepcion: {
    nombrePaciente: 'Paciente de prueba',
    tratamiento: 'Limpieza dental',
    precioBase: '150.01',
    pagoReportado: true,
    telefono: null,
    profesional: 'Dra. Prueba',
    especialidad: 'ODONTOLOGIA_GENERAL',
    nota: null,
    observacion: null,
    medioPago: null,
  },
};
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(obtenerMiCita).mockResolvedValue(reserva);
});
function mostrar() {
  const guardada = jest.fn();
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DetalleReservaModal
        id="c1"
        accion="validar"
        onCerrar={jest.fn()}
        onGuardada={guardada}
      />
    </QueryClientProvider>,
  );
  return guardada;
}
it('rechaza el comprobante con observación y mantiene la reserva sin confirmar dinero', async () => {
  jest.mocked(mantenerPagoPendiente).mockResolvedValue(reserva);
  const guardada = mostrar();
  fireEvent.change(
    await screen.findByLabelText('Observación de la revisión (opcional)'),
    { target: { value: 'No coincide el comprobante' } },
  );
  fireEvent.click(
    screen.getByRole('button', {
      name: 'Mantener pendiente / Rechazar comprobante',
    }),
  );
  await waitFor(() => expect(guardada).toHaveBeenCalledWith(reserva, false));
  expect(mantenerPagoPendiente).toHaveBeenCalledWith(
    'c1',
    'No coincide el comprobante',
  );
  expect(confirmarPagoDeReserva).not.toHaveBeenCalled();
});
it('muestra el adelanto esperado y confirma con una clave estable antes de ofrecer la ficha', async () => {
  jest
    .mocked(confirmarPagoDeReserva)
    .mockResolvedValue(
      {} as Awaited<ReturnType<typeof confirmarPagoDeReserva>>,
    );
  const guardada = mostrar();
  expect(await screen.findByText('Bs 45,01')).toBeInTheDocument();
  const confirmada = { ...reserva, estado: 'AGENDADA' as const };
  jest.mocked(obtenerMiCita).mockResolvedValue(confirmada);
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirmar pago y asegurar cita' }),
  );
  await waitFor(() => expect(guardada).toHaveBeenCalledWith(confirmada, true));
  expect(confirmarPagoDeReserva).toHaveBeenCalledWith('c1', 'clave-estable');
});
