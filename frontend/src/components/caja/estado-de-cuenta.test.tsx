import { fireEvent, render, screen } from '@testing-library/react';

import type { EstadoDeCuentaRespuesta } from '@/types/api';

import { EstadoDeCuenta } from './estado-de-cuenta';

/*
  QUE SE PRUEBA: la pestaña «Estado de cuenta» de la caja. Las cifras son las
  del backend, el abono viaja en POSITIVO (el signo lo pone el servidor) y un
  importe invalido no se envia.
*/

const CITA = {
  id: '6f1a0f3e-0000-4000-8000-0000000000c1',
  fechaHoraInicio: '2030-03-04T14:00:00.000Z',
  tratamiento: 'Endodoncia molar',
};

const ESTADO: EstadoDeCuentaRespuesta = {
  paciente: { id: '6f1a0f3e-0000-4000-8000-0000000000p1', nombreCompleto: 'Paciente Prueba' },
  costoTotal: '600.00',
  abonado: '200.00',
  reembolsado: '0.00',
  ajustes: '0.00',
  saldo: '400.00',
  movimientos: [
    {
      id: 'm2',
      tipoMovimiento: 'PAGO',
      monto: '-200.00',
      registradoEn: '2030-03-04T15:00:00.000Z',
      cita: CITA,
    },
    {
      id: 'm1',
      tipoMovimiento: 'CARGO',
      monto: '600.00',
      registradoEn: '2030-03-04T14:30:00.000Z',
      cita: CITA,
    },
  ],
  totalMovimientos: 2,
};

function montar(estado: EstadoDeCuentaRespuesta = ESTADO) {
  const onRegistrar = jest.fn();
  render(<EstadoDeCuenta estado={estado} onRegistrar={onRegistrar} enviando={false} />);
  return onRegistrar;
}

const cifra = (etiqueta: string) =>
  screen.getByText(etiqueta).nextElementSibling?.textContent;

describe('EstadoDeCuenta', () => {
  it('muestra costo total, abonado y saldo deudor tal como llegan', () => {
    montar();

    expect(cifra('Costo total de tratamientos')).toBe('Bs 600,00');
    expect(cifra('Abonado')).toBe('Bs 200,00');
    expect(cifra('Saldo deudor')).toBe('Bs 400,00');
  });

  it('un saldo negativo se muestra como saldo a favor', () => {
    montar({ ...ESTADO, saldo: '-50.00' });

    expect(cifra('Saldo a favor del paciente')).toBe('Bs 50,00');
  });

  it('el abono se envia en positivo e imputado a la cita elegida', () => {
    const onRegistrar = montar();

    fireEvent.change(screen.getByLabelText('Importe del abono'), {
      target: { value: '150.50' },
    });
    fireEvent.change(screen.getByLabelText('Imputar a una cita (opcional)'), {
      target: { value: CITA.id },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Registrar abono' }));

    expect(onRegistrar).toHaveBeenCalledWith(
      { pacienteId: ESTADO.paciente.id, monto: '150.50', citaId: CITA.id },
      expect.any(Function),
    );
  });

  it.each(['', '0', '-10', '10,5', '1.234'])(
    'un importe %p no se envia',
    (valor) => {
      const onRegistrar = montar();

      fireEvent.change(screen.getByLabelText('Importe del abono'), {
        target: { value: valor },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Registrar abono' }));

      expect(onRegistrar).not.toHaveBeenCalled();
      expect(screen.getByRole('alert')).toHaveTextContent(/mayor que cero/);
    },
  );

  it('«Saldar» propone lo pendiente, y pasarse avisa del saldo a favor', () => {
    montar();

    fireEvent.click(screen.getByRole('button', { name: 'Saldar' }));
    expect(screen.getByLabelText('Importe del abono')).toHaveValue('400.00');
    expect(screen.queryByText(/saldo a favor del paciente\./)).toBeNull();

    fireEvent.change(screen.getByLabelText('Importe del abono'), {
      target: { value: '500.00' },
    });
    expect(screen.getByText(/la diferencia quedara como saldo a favor/)).toBeInTheDocument();
  });
});
