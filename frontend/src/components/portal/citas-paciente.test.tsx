import { fireEvent, render, screen } from '@testing-library/react';
import { CitasPaciente } from './citas-paciente';
import type { CitaRespuesta } from '@/types/api';

jest.mock('./pago-de-reserva', () => ({ PagoDeReserva: () => null }));
jest.mock('./solicitar-reprogramacion', () => ({
  SolicitarReprogramacion: () => null,
}));
jest.mock('./aviso-de-reserva', () => ({
  AvisoDeReserva: () => null,
  DistintivoDeEstado: ({ texto }: { texto: string }) => <span>{texto}</span>,
}));

function cita(indice: number, estado: CitaRespuesta['estado']): CitaRespuesta {
  return {
    id: `c${indice}`,
    doctorId: 'd1',
    estado,
    fechaHoraInicio: `2030-01-${String(indice + 1).padStart(2, '0')}T14:00:00.000Z`,
    duracionMinutos: 30,
  } as CitaRespuesta;
}
const citas = [
  ...Array.from({ length: 8 }, (_, i) => cita(i, 'AGENDADA')),
  cita(8, 'RESERVADA'),
  cita(9, 'COMPLETADA'),
  cita(10, 'CANCELADA'),
];
const props = { citas, especialidades: new Map(), solicitudPorCita: new Map() };

it('ofrece la ficha solo con constancia de pago verificado y pasa su citaId', () => {
  const abrir = jest.fn();
  const verificada = {
    ...cita(0, 'AGENDADA'),
    confirmacion: { paciente: 'Paciente prueba' },
  } as CitaRespuesta;
  render(
    <CitasPaciente
      {...props}
      citas={[verificada, cita(1, 'AGENDADA'), cita(2, 'RESERVADA')]}
      filtro="proximas"
      onVerConfirmacion={abrir}
    />,
  );
  const botones = screen.getAllByRole('button', {
    name: 'Ver ficha de confirmación',
  });
  expect(botones).toHaveLength(1);
  fireEvent.click(botones[0]);
  expect(abrir).toHaveBeenCalledWith('c0');
});

it('separa pendientes de pago e historial y conserva el enlace al filtro', () => {
  const { rerender } = render(<CitasPaciente {...props} filtro="pendientes" />);
  expect(screen.getByText('Pendiente de pago')).toBeInTheDocument();
  expect(screen.queryByText('Atendida')).not.toBeInTheDocument();
  expect(
    screen.getByRole('link', { name: 'Pendientes de pago' }),
  ).toHaveAttribute('href', '/portal-paciente?vista=citas&filtro=pendientes');
  rerender(<CitasPaciente {...props} filtro="historial" />);
  expect(screen.getByText('Atendida')).toBeInTheDocument();
  expect(screen.getByText('Cancelada')).toBeInTheDocument();
  expect(screen.queryByText('Pendiente de pago')).not.toBeInTheDocument();
});

it('limita la lista a seis citas por página', () => {
  render(<CitasPaciente {...props} filtro="proximas" />);
  expect(screen.getAllByRole('listitem')).toHaveLength(6);
  fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(3);
  expect(screen.getByText('Página 2 de 2')).toBeInTheDocument();
});
