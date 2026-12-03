import { fireEvent, render, screen } from '@testing-library/react';
import {
  AntecedentePretriajeModal,
  PretriajeBadge,
} from './antecedente-pretriaje-modal';
import type { CitaRespuesta } from '@/types/api';

export const cita: CitaRespuesta = {
  id: 'c1',
  pacienteId: 'p1',
  doctorId: 'd1',
  tipoTratamientoId: 't1',
  estado: 'RESERVADA',
  ocupaAgenda: true,
  fechaHoraInicio: '2030-01-10T14:00:00.000Z',
  fechaHoraFin: '2030-01-10T14:45:00.000Z',
  duracionMinutos: 45,
  reservaExpiraEn: '2030-01-09T14:00:00.000Z',
  creadoPor: 'u1',
  creadoEn: '2030-01-08T14:00:00.000Z',
  transicionesPermitidas: [],
  triaje: {
    referencia: '88888888-8888-4888-8888-888888888888',
    descripcionOriginal: 'Me duele una muela.\n  Empezó anoche.',
    urgencia: 'ALTA',
    especialidadSugerida: 'ENDODONCIA',
    razonamientoOrientativo: 'Requiere valoración de la molestia.',
    clasificadoEn: '2030-01-08T14:00:00.000Z',
  },
};
const props = {
  cita,
  cargando: false,
  nombrePaciente: 'Paciente de prueba',
  nombreTratamiento: 'Limpieza dental',
  onCerrar: jest.fn(),
  onReintentar: jest.fn(),
};
it('muestra el motivo exacto sin sustituirlo por la orientación y enlaza al historial correcto', () => {
  render(<AntecedentePretriajeModal {...props} />);
  expect(
    screen.getByText(
      (_, el) =>
        el?.tagName === 'P' &&
        el.textContent === cita.triaje!.descripcionOriginal,
    ),
  ).toBeInTheDocument();
  expect(screen.getByRole('dialog')).toHaveTextContent('Paciente de prueba');
  expect(screen.getByText('Urgencia alta')).toBeInTheDocument();
  expect(screen.getByText(cita.triaje!.referencia)).toBeInTheDocument();
  expect(
    screen.getByRole('link', { name: 'Ficha clínica / Odontograma' }),
  ).toHaveAttribute('href', '/odontologo/historial/p1');
  expect(
    screen.getByText(/No constituye un diagnóstico clínico/),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
  expect(props.onCerrar).toHaveBeenCalled();
});
it('identifica las sesiones antiguas sin inventar el texto original', () => {
  render(
    <AntecedentePretriajeModal
      {...props}
      cita={{ ...cita, triaje: { ...cita.triaje!, descripcionOriginal: null } }}
    />,
  );
  expect(
    screen.getByText(/El texto original no se conservó/),
  ).toBeInTheDocument();
});
it('una respuesta sin pretriaje no ofrece acciones clínicas', () => {
  render(
    <AntecedentePretriajeModal
      {...props}
      cita={{ ...cita, triaje: undefined }}
    />,
  );
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(
    'no tiene un antecedente',
  );
});
it('los badges distinguen la urgencia alta de las orientaciones restantes', () => {
  render(
    <>
      <PretriajeBadge urgencia="ALTA" />
      <PretriajeBadge urgencia="MEDIA" />
    </>,
  );
  expect(screen.getByText('Pretriaje · Urgencia alta')).toBeInTheDocument();
  expect(screen.getByText('Con pretriaje')).toBeInTheDocument();
});
