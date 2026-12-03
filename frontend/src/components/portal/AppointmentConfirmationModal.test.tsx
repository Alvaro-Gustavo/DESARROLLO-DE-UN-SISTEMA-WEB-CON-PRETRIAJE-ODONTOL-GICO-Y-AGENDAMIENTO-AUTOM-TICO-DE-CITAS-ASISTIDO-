import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppointmentConfirmationModal } from './AppointmentConfirmationModal';
import type { CitaRespuesta } from '@/types/api';
import { descargarPdfConfirmacion } from '@/lib/portal/pdf-confirmacion';

jest.mock('../../lib/portal/pdf-confirmacion', () => ({
  descargarPdfConfirmacion: jest.fn(),
}));

const cita = {
  id: '6f1a0f3e-0000-4000-8000-0000000000d1',
  estado: 'AGENDADA',
  duracionMinutos: 45,
  fechaHoraInicio: '2026-12-03T14:00:00.000Z',
  confirmacion: {
    paciente: 'Paciente de prueba',
    profesional: 'Dra. de prueba',
    especialidad: 'ODONTOLOGIA_GENERAL',
    tratamiento: 'Limpieza dental',
    total: '150.00',
    adelanto: '45.00',
    saldo: '105.00',
    verificadoEn: '2026-12-02T17:00:00.000Z',
  },
} as CitaRespuesta;

it('muestra datos, importes y hora de la clínica y abre la impresión', () => {
  const imprimir = jest
    .spyOn(window, 'print')
    .mockImplementation(() => undefined);
  const cerrar = jest.fn();
  render(<AppointmentConfirmationModal open cita={cita} onCerrar={cerrar} />);
  const dialogo = screen.getByRole('dialog');
  expect(dialogo).toHaveTextContent('Paciente de prueba');
  expect(dialogo).toHaveTextContent('Limpieza dental (45 min)');
  expect(dialogo).toHaveTextContent('Dra. de prueba');
  expect(dialogo).toHaveTextContent('jueves, 3 de diciembre de 2026');
  expect(dialogo).toHaveTextContent(/10:00/);
  expect(dialogo).toHaveTextContent(/Bs 45,00/);
  expect(dialogo).toHaveTextContent(/Bs 105,00/);
  expect(dialogo).toHaveTextContent(/Bs 150,00/);
  fireEvent.click(screen.getByRole('button', { name: /^Imprimir$/ }));
  expect(imprimir).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
  expect(cerrar).toHaveBeenCalled();
  imprimir.mockRestore();
});

it('identifica el pago total sin presentarlo como un adelanto del 30%', () => {
  render(
    <AppointmentConfirmationModal
      open
      cita={{
        ...cita,
        confirmacion: {
          ...cita.confirmacion!,
          porcentaje: 100,
          adelanto: '150.00',
          saldo: '0.00',
        },
      }}
      onCerrar={jest.fn()}
    />,
  );
  expect(screen.getByRole('dialog')).toHaveTextContent(
    'Su pago total del 100%',
  );
  expect(screen.getByRole('dialog')).toHaveTextContent(
    'Pago total recibido (100%)',
  );
  expect(screen.getByRole('dialog')).not.toHaveTextContent(
    'Adelanto pagado (30%)',
  );
});

it('descarga el PDF sin abrir impresión y evita envíos duplicados', async () => {
  const imprimir = jest
    .spyOn(window, 'print')
    .mockImplementation(() => undefined);
  let terminar!: () => void;
  jest.mocked(descargarPdfConfirmacion).mockReturnValueOnce(
    new Promise<void>((resolve) => {
      terminar = resolve;
    }),
  );
  render(
    <AppointmentConfirmationModal open cita={cita} onCerrar={jest.fn()} />,
  );
  const descargar = screen.getByRole('button', { name: 'Descargar PDF' });
  fireEvent.click(descargar);
  expect(
    screen.getByRole('button', { name: 'Preparando PDF…' }),
  ).toBeDisabled();
  expect(descargarPdfConfirmacion).toHaveBeenCalledWith(cita);
  expect(imprimir).not.toHaveBeenCalled();
  terminar();
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Descargar PDF' })).toBeEnabled(),
  );
  imprimir.mockRestore();
});

it('permite reintentar si falla la descarga', async () => {
  jest
    .mocked(descargarPdfConfirmacion)
    .mockRejectedValueOnce(new Error('fallo'));
  render(
    <AppointmentConfirmationModal open cita={cita} onCerrar={jest.fn()} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Descargar PDF' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'No se pudo descargar',
  );
  expect(screen.getByRole('button', { name: 'Descargar PDF' })).toBeEnabled();
});

it('carga, permite reintentar y no ofrece imprimir datos fallidos o no verificados', () => {
  const props = {
    open: true,
    cita: null,
    onCerrar: jest.fn(),
    onReintentar: jest.fn(),
  };
  const { rerender } = render(
    <AppointmentConfirmationModal {...props} cargando />,
  );
  expect(screen.getByRole('status')).toHaveTextContent('Cargando');
  expect(
    screen.queryByRole('button', { name: /Imprimir/ }),
  ).not.toBeInTheDocument();
  rerender(
    <AppointmentConfirmationModal {...props} error="No se pudo cargar" />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(props.onReintentar).toHaveBeenCalled();
  rerender(
    <AppointmentConfirmationModal
      {...props}
      cita={{ ...cita, confirmacion: null }}
    />,
  );
  expect(screen.getByRole('status')).toHaveTextContent(
    'no tiene una confirmación',
  );
  expect(
    screen.queryByRole('button', { name: /Imprimir/ }),
  ).not.toBeInTheDocument();
});

it('mantiene una copia imprimible sin botones y sin inventar importes antiguos', () => {
  render(
    <AppointmentConfirmationModal
      open
      cita={{
        ...cita,
        confirmacion: { ...cita.confirmacion!, total: null, saldo: null },
      }}
      onCerrar={jest.fn()}
    />,
  );
  expect(screen.getByRole('dialog')).toHaveTextContent('No disponible');
  const raizImpresion = document.body.querySelector(
    '[data-print-confirmation] article',
  );
  expect(raizImpresion).not.toBeNull();
  expect(raizImpresion?.querySelector('button')).toBeNull();
});
