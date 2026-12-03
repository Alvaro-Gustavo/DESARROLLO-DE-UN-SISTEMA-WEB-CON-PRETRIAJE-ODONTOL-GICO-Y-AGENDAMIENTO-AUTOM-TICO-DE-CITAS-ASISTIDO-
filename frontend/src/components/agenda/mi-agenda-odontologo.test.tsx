import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MiAgendaOdontologo } from './mi-agenda-odontologo';
import type { CitaRespuesta } from '@/types/api';
import { aClaveDeDia } from '@/lib/fecha';

const reemplazar = jest.fn();
const cita: CitaRespuesta = {
  id: 'cita-aviso',
  pacienteId: 'p1',
  doctorId: 'd1',
  tipoTratamientoId: 't1',
  estado: 'AGENDADA',
  ocupaAgenda: true,
  fechaHoraInicio: '2030-01-10T14:00:00.000Z',
  fechaHoraFin: '2030-01-10T14:45:00.000Z',
  duracionMinutos: 45,
  reservaExpiraEn: null,
  creadoPor: 'u1',
  creadoEn: '2030-01-08T14:00:00.000Z',
  transicionesPermitidas: [],
  triaje: {
    referencia: 'pretriaje-uuid',
    descripcionOriginal: 'Me duele una muela desde ayer.',
    urgencia: 'ALTA',
    especialidadSugerida: 'ENDODONCIA',
    razonamientoOrientativo: 'Consultar con el especialista.',
    clasificadoEn: '2030-01-08T14:00:00.000Z',
  },
};
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: reemplazar }),
  useSearchParams: () => new URLSearchParams('cita=cita-aviso&antecedente=1'),
}));
jest.mock('../../lib/api/reservas', () => ({
  obtenerMiCita: () => Promise.resolve(cita),
}));
jest.mock('../../lib/query/use-clinico', () => ({
  usePerfilActual: () => ({ data: { id: 'u-doc', rol: 'ODONTOLOGO' } }),
}));
jest.mock('../../lib/query/use-catalogo', () => ({
  useMiPerfilDoctor: () => ({ data: { id: 'd1' } }),
}));
jest.mock('../../lib/query/use-datos-de-mostrador', () => ({
  useDatosDeMostrador: () => ({
    nombrePorPaciente: new Map([['p1', 'Paciente de prueba']]),
    nombrePorTratamiento: new Map([['t1', 'Tratamiento de prueba']]),
    precioPorTratamiento: new Map(),
  }),
}));
jest.mock('../../lib/query/use-agenda', () => ({
  useDoctores: () => ({
    data: {
      items: [
        { id: 'd1', especialidad: 'ENDODONCIA', numeroColegiatura: 'COL-1' },
      ],
    },
    isPending: false,
  }),
  useAgendaDelDia: () => ({ data: { items: [cita] }, isPending: false }),
  useAgendarCita: () => ({ isPending: false }),
  useCambiarEstadoDeCita: () => ({ isPending: false }),
  useConfirmarPagoDeReserva: () => ({ isPending: false }),
}));
beforeAll(() => {
  HTMLElement.prototype.scrollIntoView = jest.fn();
});
it('abre el antecedente del aviso, cambia el día y resalta la cita sin perder las acciones de la agenda', async () => {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MiAgendaOdontologo />
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Me duele una muela desde ayer.',
    ),
  );
  await waitFor(() =>
    expect(screen.getByLabelText('Fecha de la agenda')).toHaveValue(
      aClaveDeDia(new Date(cita.fechaHoraInicio)),
    ),
  );
  expect(document.getElementById('cita-cita-aviso')).toHaveClass('ring-2');
  expect(screen.getByText('Pretriaje · Urgencia alta')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^Cerrar$/ }));
  expect(reemplazar).toHaveBeenCalledWith('/odontologo/agenda', {
    scroll: false,
  });
});
