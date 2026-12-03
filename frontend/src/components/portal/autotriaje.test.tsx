import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { autotriajarse } from '@/lib/api/asistencia';
import { Autotriaje } from './autotriaje';

jest.mock('../../lib/api/asistencia', () => ({ autotriajarse: jest.fn() }));

const sesion = {
  id: 'orientacion-de-prueba',
  pacienteId: 'paciente-prueba',
  urgencia: 'MEDIA' as const,
  especialidadSugerida: 'ENDODONCIA' as const,
  razonamientoOrientativo: 'Consultar la molestia con un especialista.',
  esOrientativo: true as const,
  creadoEn: '2026-12-02T12:00:00.000Z',
};

function montar() {
  const onReservar = jest.fn();
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { mutations: { retry: false } } })
      }
    >
      <Autotriaje onReservar={onReservar} />
    </QueryClientProvider>,
  );
  return onReservar;
}

it('exige diez caracteres y pasa la misma referencia a la reserva solo al pulsar el CTA', async () => {
  jest.mocked(autotriajarse).mockResolvedValue(sesion);
  const onReservar = montar();
  const campo = screen.getByRole('textbox');
  fireEvent.change(campo, { target: { value: 'me duele' } });
  expect(
    screen.getByRole('button', { name: 'Orientar mi molestia' }),
  ).toBeDisabled();
  const descripcion = '  Me duele un molar al morder.\nDesde ayer.  ';
  fireEvent.change(campo, { target: { value: descripcion } });
  fireEvent.click(screen.getByRole('button', { name: 'Orientar mi molestia' }));
  expect(await screen.findByText('orientacion-de-prueba')).toBeInTheDocument();
  expect(autotriajarse).toHaveBeenCalledWith(descripcion);
  expect(onReservar).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole('button', { name: 'Reservar con esta orientacion' }),
  );
  expect(onReservar).toHaveBeenCalledWith(sesion);
  expect(screen.getByText('Esto no es un diagnostico.')).toBeInTheDocument();
});

it('permite reintentar y reservar sin orientación si el asistente falla', async () => {
  jest
    .mocked(autotriajarse)
    .mockRejectedValue(new Error('Servicio no disponible'));
  montar();
  fireEvent.change(screen.getByRole('textbox'), {
    target: { value: 'Me duele un molar al morder.' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Orientar mi molestia' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'reservar directamente',
  );
  expect(
    screen.getByRole('button', { name: 'Orientar mi molestia' }),
  ).toBeEnabled();
});
