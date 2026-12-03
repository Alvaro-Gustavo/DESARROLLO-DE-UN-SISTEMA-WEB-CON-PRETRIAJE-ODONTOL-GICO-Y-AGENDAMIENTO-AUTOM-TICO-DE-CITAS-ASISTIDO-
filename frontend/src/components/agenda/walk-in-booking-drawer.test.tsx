import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WalkInBookingDrawer } from './walk-in-booking-drawer';
import { agendarPresencial } from '@/lib/api/recepcion-presencial';
import { ErrorDeApi } from '@/lib/http/errores';
import type { CitaRespuesta, DoctorListadoRespuesta } from '@/types/api';

jest.mock('./buscador-de-paciente', () => ({
  BuscadorDePaciente: ({
    onSeleccionar,
  }: {
    onSeleccionar: (p: unknown) => void;
  }) => (
    <button
      type="button"
      onClick={() =>
        onSeleccionar({
          id: 'p1',
          nombreCompleto: 'Paciente presencial',
          usuarioId: null,
        })
      }
    >
      Elegir paciente sin cuenta
    </button>
  ),
}));
jest.mock('../../lib/query/use-agenda', () => ({
  useCatalogoOfertable: () => ({
    data: {
      items: [
        {
          id: 't1',
          nombre: 'Limpieza',
          precioBase: '150.00',
          duracionMinutos: 45,
        },
      ],
    },
    isPending: false,
  }),
}));
jest.mock('../../lib/query/use-recepcion-presencial', () => ({
  useHuecosRecepcion: () => ({
    data: {
      dias: [
        {
          huecos: [{ inicio: '10:00', inicioUtc: '2030-01-10T14:00:00.000Z' }],
        },
      ],
    },
    isPending: false,
    isFetching: false,
    refetch: jest.fn().mockResolvedValue(undefined),
  }),
}));

beforeEach(() => jest.clearAllMocks());

function prepararPacienteNuevo() {
  const guardada = jest.fn();
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { mutations: { retry: false } } })
      }
    >
      <WalkInBookingDrawer
        dia={new Date('2030-01-10T12:00:00.000Z')}
        doctores={[
          {
            id: 'd1',
            nombrePublico: 'Dra. Prueba',
            especialidad: 'ENDODONCIA',
          } as DoctorListadoRespuesta,
        ]}
        onCerrar={jest.fn()}
        onGuardada={guardada}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(
    screen.getByRole('button', {
      name: '+ Nuevo paciente (registro presencial)',
    }),
  );
  fireEvent.change(screen.getByLabelText('Nombre completo'), {
    target: { value: 'Paciente nuevo' },
  });
  fireEvent.change(screen.getByLabelText('Teléfono / WhatsApp'), {
    target: { value: '70000123' },
  });
  fireEvent.change(screen.getByLabelText('Fecha de nacimiento'), {
    target: { value: '1990-01-01' },
  });
  fireEvent.change(screen.getByRole('combobox', { name: /^Profesional/ }), {
    target: { value: 'd1' },
  });
  fireEvent.change(screen.getByRole('combobox', { name: /^Tratamiento/ }), {
    target: { value: 't1' },
  });
  fireEvent.click(screen.getByRole('button', { name: '10:00' }));
  return guardada;
}

it('registra y agenda al nuevo paciente con un clic sin seleccionar un ID del buscador', async () => {
  jest
    .mocked(agendarPresencial)
    .mockResolvedValue({ id: 'cita-nueva' } as CitaRespuesta);
  const guardada = prepararPacienteNuevo();
  const confirmar = screen.getByRole('button', {
    name: 'Confirmar y agendar cita',
  });
  expect(confirmar).toBeEnabled();
  expect(
    screen.queryByRole('button', { name: 'Guardar paciente' }),
  ).not.toBeInTheDocument();
  fireEvent.click(confirmar);
  fireEvent.click(confirmar);
  await waitFor(() => expect(guardada).toHaveBeenCalled());
  expect(agendarPresencial).toHaveBeenCalledTimes(1);
  expect(agendarPresencial).toHaveBeenCalledWith(
    expect.objectContaining({
      pacienteId: undefined,
      presencial: expect.objectContaining({
        pago: 'VERIFICADO',
        nuevoPaciente: {
          nombreCompleto: 'Paciente nuevo',
          telefonoContacto: '70000123',
          fechaNacimiento: '1990-01-01',
        },
      }),
    }),
    expect.any(String),
  );
});

it('también envía el registro nuevo cuando se deja pendiente el pago', async () => {
  jest
    .mocked(agendarPresencial)
    .mockResolvedValue({ id: 'cita-pendiente' } as CitaRespuesta);
  const guardada = prepararPacienteNuevo();
  fireEvent.click(
    screen.getByRole('radio', { name: /Dejar pendiente de pago/ }),
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirmar y agendar cita' }),
  );
  await waitFor(() => expect(guardada).toHaveBeenCalled());
  expect(agendarPresencial).toHaveBeenCalledWith(
    expect.objectContaining({
      presencial: expect.objectContaining({
        pago: 'PENDIENTE',
        nuevoPaciente: expect.any(Object),
      }),
    }),
    expect.any(String),
  );
});

it.each([400, 422, 500])(
  'muestra el error HTTP %s y conserva los datos y la clave para reintentar',
  async (status) => {
    jest
      .mocked(agendarPresencial)
      .mockRejectedValueOnce(
        new ErrorDeApi(
          status,
          'No se pudo completar la solicitud de prueba',
          'referencia-prueba',
        ),
      )
      .mockResolvedValueOnce({ id: 'cita-reintento' } as CitaRespuesta);
    const guardada = prepararPacienteNuevo();
    fireEvent.click(
      screen.getByRole('button', { name: 'Confirmar y agendar cita' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No se pudo completar la solicitud de prueba',
    );
    expect(screen.getByLabelText('Nombre completo')).toHaveValue(
      'Paciente nuevo',
    );
    expect(screen.getByLabelText('Teléfono / WhatsApp')).toHaveValue(
      '70000123',
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Confirmar y agendar cita' }),
    );
    await waitFor(() => expect(guardada).toHaveBeenCalled());
    expect(jest.mocked(agendarPresencial).mock.calls[0][1]).toBe(
      jest.mocked(agendarPresencial).mock.calls[1][1],
    );
  },
);

it('explica el teléfono inválido sin enviar la reserva', () => {
  prepararPacienteNuevo();
  fireEvent.change(screen.getByLabelText('Teléfono / WhatsApp'), {
    target: { value: 'abc' },
  });
  expect(
    screen.getByRole('button', { name: 'Confirmar y agendar cita' }),
  ).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent(
    'teléfono de 7 a 15 dígitos',
  );
  expect(agendarPresencial).not.toHaveBeenCalled();
});
jest.mock('../../lib/api/recepcion-presencial', () => ({
  agendarPresencial: jest.fn(),
  registrarPresencial: jest.fn(),
  especialidadLegible: (s: string) => s,
}));

it('agenda un paciente sin cuenta con el pago verificado del 30% y una clave estable', async () => {
  jest
    .mocked(agendarPresencial)
    .mockResolvedValue({ id: 'c1' } as CitaRespuesta);
  const guardada = jest.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WalkInBookingDrawer
        dia={new Date('2030-01-10T12:00:00.000Z')}
        doctores={[
          {
            id: 'd1',
            nombrePublico: 'Dra. Prueba',
            especialidad: 'ENDODONCIA',
          } as DoctorListadoRespuesta,
        ]}
        onCerrar={jest.fn()}
        onGuardada={guardada}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Elegir paciente sin cuenta' }),
  );
  fireEvent.change(screen.getByRole('combobox', { name: /^Profesional/ }), {
    target: { value: 'd1' },
  });
  fireEvent.change(screen.getByRole('combobox', { name: /^Tratamiento/ }), {
    target: { value: 't1' },
  });
  fireEvent.click(screen.getByRole('button', { name: '10:00' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirmar y agendar cita' }),
  );
  await waitFor(() => expect(guardada).toHaveBeenCalled());
  expect(agendarPresencial).toHaveBeenCalledWith(
    expect.objectContaining({
      pacienteId: 'p1',
      fechaHoraFin: '2030-01-10T14:45:00.000Z',
      presencial: expect.objectContaining({
        pago: 'VERIFICADO',
        porcentaje: 30,
        medio: 'EFECTIVO',
      }),
    }),
    expect.any(String),
  );
  expect(
    screen.queryByLabelText(/^(Correo|Contraseña|CI)$/),
  ).not.toBeInTheDocument();
});

it('el alta nueva muestra solo nombre, teléfono y nacimiento y bloquea agendar con la selección anterior', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WalkInBookingDrawer
        dia={new Date('2030-01-10T12:00:00.000Z')}
        doctores={[
          {
            id: 'd1',
            nombrePublico: 'Dra. Prueba',
            especialidad: 'ENDODONCIA',
          } as DoctorListadoRespuesta,
        ]}
        onCerrar={jest.fn()}
        onGuardada={jest.fn()}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Elegir paciente sin cuenta' }),
  );
  fireEvent.change(screen.getByRole('combobox', { name: /^Profesional/ }), {
    target: { value: 'd1' },
  });
  fireEvent.change(screen.getByRole('combobox', { name: /^Tratamiento/ }), {
    target: { value: 't1' },
  });
  fireEvent.click(screen.getByRole('button', { name: '10:00' }));
  expect(
    screen.getByRole('button', { name: 'Confirmar y agendar cita' }),
  ).toBeEnabled();
  fireEvent.click(
    screen.getByRole('button', {
      name: '+ Nuevo paciente (registro presencial)',
    }),
  );
  expect(screen.getByLabelText('Nombre completo')).toBeInTheDocument();
  expect(screen.getByLabelText('Teléfono / WhatsApp')).toBeInTheDocument();
  expect(screen.getByLabelText('Fecha de nacimiento')).toBeInTheDocument();
  expect(
    screen.queryByLabelText(/^(CI|Correo|Contraseña)$/),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Confirmar y agendar cita' }),
  ).toBeDisabled();
});
