import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { reservarCita } from '@/lib/api/reservas';

import { enlaceDeReserva } from '@/components/equipo/catalogo-del-profesional';
import type {
  DoctorListadoRespuesta,
  PaginaRespuesta,
  TipoTratamientoRespuesta,
} from '@/types/api';

import { leerPreseleccion, ReservarCita } from './reservar-cita';

/*
  QUE SE PRUEBA: el enlace profundo de reserva de punta a punta en el cliente.

    1. El directorio construye `?profesionalId=&tratamientoId=`.
    2. `leerPreseleccion` lo valida (los dos, con formato UUID).
    3. `ReservarCita` arranca con profesional y tratamiento elegidos y muestra el
       paso 3 (Dia) sin que nadie pulse nada.

  La API se sustituye: lo que se comprueba es la preseleccion, no la red.
*/

const DOCTOR = '6f1a0f3e-0000-4000-8000-0000000000d1';
const OTRO_DOCTOR = '6f1a0f3e-0000-4000-8000-0000000000d2';
const TRATAMIENTO = '6f1a0f3e-0000-4000-8000-0000000000e1';

jest.mock('../../lib/api/reservas', () => ({
  listarProfesionales: (): Promise<PaginaRespuesta<DoctorListadoRespuesta>> =>
    Promise.resolve({
      items: [
        {
          id: '6f1a0f3e-0000-4000-8000-0000000000d1',
          usuarioId: 'u1',
          especialidad: 'ENDODONCIA',
          numeroColegiatura: 'COL-1',
          creadoEn: '2026-01-01T00:00:00.000Z',
          nombrePublico: 'Dra. Ana Quiroga',
          descripcionCorta: null,
          fotoUrl: null,
        },
        {
          id: '6f1a0f3e-0000-4000-8000-0000000000d2',
          usuarioId: 'u2',
          especialidad: 'ORTODONCIA',
          numeroColegiatura: 'COL-2',
          creadoEn: '2026-01-01T00:00:00.000Z',
          nombrePublico: null,
          descripcionCorta: null,
          fotoUrl: null,
        },
      ],
      total: 2,
      pagina: 1,
      tamanoPagina: 100,
      totalPaginas: 1,
    }),
  listarTratamientosOfertables: (): Promise<
    PaginaRespuesta<TipoTratamientoRespuesta>
  > =>
    Promise.resolve({
      items: [
        {
          id: '6f1a0f3e-0000-4000-8000-0000000000e1',
          doctorId: '6f1a0f3e-0000-4000-8000-0000000000d1',
          nombre: 'Endodoncia molar',
          precioBase: '450.00',
          duracionMinutos: 90,
          activo: true,
          imagenUrl: null,
          descripcion: null,
        },
      ],
      total: 1,
      pagina: 1,
      tamanoPagina: 100,
      totalPaginas: 1,
    }),
  consultarHuecos: () =>
    Promise.resolve({
      dias: [
        {
          huecos: [{ inicio: '10:00', inicioUtc: '2030-01-10T14:00:00.000Z' }],
          motivoSinHuecos: null,
        },
      ],
    }),
  reservarCita: jest.fn().mockImplementation(() =>
    Promise.resolve({
      id: 'reserva-nueva',
      estado: 'RESERVADA',
      reservaExpiraEn: new Date(Date.now() + 3600000).toISOString(),
    }),
  ),
}));

jest.mock('../../lib/api/configuracion', () => ({
  obtenerQrDeCobro: () => Promise.resolve({ qrUrl: '/uploads/qr.png' }),
}));

function montar(preseleccion: ReturnType<typeof leerPreseleccion>) {
  const cliente = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={cliente}>
      <ReservarCita
        preseleccion={preseleccion}
        triaje={{ id: 'triaje-1', especialidad: 'Endodoncia' }}
      />
    </QueryClientProvider>,
  );
}

describe('Enlace profundo de reserva', () => {
  beforeAll(() => {
    // jsdom no implementa el desplazamiento; el componente lo usa al llegar al paso 3.
    Element.prototype.scrollIntoView = jest.fn();
  });

  it('el directorio construye el enlace con los dos parametros', () => {
    const enlace = enlaceDeReserva(DOCTOR, TRATAMIENTO);
    const url = new URL(enlace, 'http://x');

    expect(url.pathname).toBe('/portal-paciente');
    expect(url.searchParams.get('profesionalId')).toBe(DOCTOR);
    expect(url.searchParams.get('tratamientoId')).toBe(TRATAMIENTO);
    expect(url.hash).toBe('#reservar-cita');
  });

  it('leerPreseleccion exige los dos y con formato UUID', () => {
    const p = (q: string) => leerPreseleccion(new URLSearchParams(q));

    expect(p(`profesionalId=${DOCTOR}&tratamientoId=${TRATAMIENTO}`)).toEqual({
      profesionalId: DOCTOR,
      tratamientoId: TRATAMIENTO,
    });
    expect(p(`profesionalId=${DOCTOR}`)).toBeNull();
    expect(p(`profesionalId=x';drop&tratamientoId=${TRATAMIENTO}`)).toBeNull();
    expect(p('')).toBeNull();
  });

  it('con preseleccion, arranca en el paso 3 con profesional y tratamiento marcados', async () => {
    montar({ profesionalId: DOCTOR, tratamientoId: TRATAMIENTO });

    expect(
      await screen.findByRole('heading', { name: '3. Fecha y hora' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Dra\. Ana Quiroga/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Solo falta el dia y la hora/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Atrás' }));
    expect(
      screen.getByRole('button', { name: /^Endodoncia molar/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Atrás' }));
    expect(
      screen.getByRole('button', { name: /Dra\. Ana Quiroga/ }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('sin preseleccion, empieza en el paso 1 como siempre', async () => {
    montar(null);

    expect(
      await screen.findByRole('button', { name: /Dra\. Ana Quiroga/ }),
    ).toHaveAttribute('aria-pressed', 'false');
    expect(
      screen.queryByRole('heading', { name: '3. Fecha y hora' }),
    ).toBeNull();
  });

  it('un tratamiento que ese profesional no ofrece no preselecciona: lo avisa', async () => {
    montar({
      profesionalId: OTRO_DOCTOR,
      tratamientoId: TRATAMIENTO.replace('e1', 'e9'),
    });

    expect(
      await screen.findByText(/ya no esta disponible/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: '3. Fecha y hora' }),
    ).toBeNull();
  });

  it('avanza por selección, confirma antes de crear y adjunta la orientación al pago', async () => {
    montar(null);
    fireEvent.click(
      await screen.findByRole('button', { name: /Dra\. Ana Quiroga/ }),
    );
    expect(
      screen.getByRole('heading', { name: '2. Tratamiento' }),
    ).toBeInTheDocument();
    fireEvent.click(
      await screen.findByRole('button', { name: /^Endodoncia molar/ }),
    );
    expect(
      screen.getByRole('heading', { name: '3. Fecha y hora' }),
    ).toBeInTheDocument();
    const selector = screen.getByRole('combobox') as HTMLSelectElement;
    fireEvent.change(selector, {
      target: { value: selector.options[1].value },
    });
    const crear = jest.mocked(reservarCita);
    crear.mockClear();
    fireEvent.click(await screen.findByRole('button', { name: '10:00' }));
    expect(crear).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar horario' }));
    await waitFor(() => expect(crear).toHaveBeenCalledTimes(1));
    expect(crear).toHaveBeenCalledWith(
      expect.objectContaining({
        doctorId: DOCTOR,
        tipoTratamientoId: TRATAMIENTO,
        triajeSesionId: 'triaje-1',
        fechaHoraInicio: '2030-01-10T14:00:00.000Z',
        fechaHoraFin: '2030-01-10T15:30:00.000Z',
      }),
    );
    expect(
      await screen.findByRole('heading', { name: '4. Confirmación y pago' }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('img', { name: /QR de cobro/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/135,00|135\.00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hacer otra reserva' }));
    expect(
      screen.getByRole('heading', { name: '1. Profesional' }),
    ).toBeInTheDocument();
  });
});
