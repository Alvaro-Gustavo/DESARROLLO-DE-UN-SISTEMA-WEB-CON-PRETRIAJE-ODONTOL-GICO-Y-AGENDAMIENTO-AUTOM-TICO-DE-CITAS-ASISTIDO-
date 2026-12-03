import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';

import { claves } from '@/lib/query/claves';
import type { QrDeCobroRespuesta } from '@/types/api';

import { DistintivoDeEstado } from './aviso-de-reserva';
import { TarjetaDePago } from './tarjeta-de-pago';

/*
  QUE SE PRUEBA: que el paciente ve el importe exacto y la instruccion, y que el
  QR que se pinta es la imagen que subio recepcion — o ninguno. Un QR inventado
  haria que alguien pagara a una cuenta que no es la de la clinica.

  La respuesta de `GET /configuracion/qr` se siembra en la cache (la consulta
  tiene 30 s de frescura): no hay red, y ninguna variable de entorno interviene.
*/

const QR_URL = '/uploads/sistema/0b5c1f2e-0000-4000-8000-000000000001.png';

function montar(qr: QrDeCobroRespuesta) {
  const cliente = new QueryClient();
  cliente.setQueryData(claves.qrDeCobro(), qr);
  return render(
    <QueryClientProvider client={cliente}>
      <TarjetaDePago
        adelanto="60.00"
        precioBase="200.00"
        tratamiento="Endodoncia"
      />
    </QueryClientProvider>,
  );
}

describe('TarjetaDePago', () => {
  it('muestra el importe exacto del adelanto y la instruccion literal', () => {
    montar({ qrUrl: QR_URL, actualizadoEn: '2026-10-09T12:00:00.000Z' });

    expect(screen.getByText(/60,00/)).toBeInTheDocument();
    expect(screen.getByText(/Endodoncia/)).toBeInTheDocument();
    expect(
      screen.getByText(
        'Escanee para pagar el 30% de adelanto. Su cita quedara asegurada cuando recepcion confirme la transferencia.',
      ),
    ).toBeInTheDocument();
  });

  it('con el QR configurado, pinta la imagen que subio recepcion', () => {
    montar({ qrUrl: QR_URL, actualizadoEn: '2026-10-09T12:00:00.000Z' });

    const imagen = screen.getByAltText('QR de cobro de la clinica');
    expect(imagen.getAttribute('src')).toBe(QR_URL);
    expect(screen.queryByText(/aun no esta configurado/)).toBeNull();
  });

  it('sin configurar NO pinta ningun QR: avisa y remite a recepcion', () => {
    montar({ qrUrl: null, actualizadoEn: null });

    expect(screen.queryByAltText('QR de cobro de la clinica')).toBeNull();
    expect(screen.getByText(/aun no esta configurado/)).toBeInTheDocument();
  });
});

describe('DistintivoDeEstado — color por lo que pide al paciente', () => {
  it('RESERVADA en ambar: pide accion', () => {
    render(<DistintivoDeEstado estado="RESERVADA" texto="Pendiente de pago" />);

    expect(screen.getByText('Pendiente de pago').className).toMatch(/amber/);
  });

  it('AGENDADA en verde con texto blanco sobre el tono 700 (contraste AA)', () => {
    render(<DistintivoDeEstado estado="AGENDADA" texto="Agendada" />);

    const clases = screen.getByText('Agendada').className;
    expect(clases).toMatch(/bg-emerald-700/);
    expect(clases).toMatch(/text-white/);
  });
});
