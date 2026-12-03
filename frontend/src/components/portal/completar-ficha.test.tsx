import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { COOKIE_NOMBRE_SUGERIDO, CompletarFicha } from './completar-ficha';

/*
  QUE SE PRUEBA: el formulario que ve el paciente que entro con Google por
  primera vez. Sugiere el nombre de Google, exige la fecha de nacimiento y
  envia la ficha propia.
*/

jest.mock('../../lib/api/padron', () => ({ completarMiFicha: jest.fn() }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const padron = require('../../lib/api/padron') as { completarMiFicha: jest.Mock };

describe('CompletarFicha', () => {
  beforeEach(() => {
    padron.completarMiFicha.mockReset();
    document.cookie = `${COOKIE_NOMBRE_SUGERIDO}=${encodeURIComponent('Lucia Perez')}; path=/`;
  });

  it('sugiere el nombre que dio Google', () => {
    render(<CompletarFicha onCompletada={() => undefined} />);

    expect(screen.getByLabelText('Nombre completo')).toHaveValue('Lucia Perez');
  });

  it('sin fecha de nacimiento no envia nada', () => {
    render(<CompletarFicha onCompletada={() => undefined} />);

    fireEvent.click(screen.getByRole('button', { name: 'Guardar mis datos' }));

    expect(padron.completarMiFicha).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/fecha de nacimiento/);
  });

  it('envia la ficha, olvida el nombre sugerido y avisa', async () => {
    const ficha = { id: 'p-1', nombreCompleto: 'Lucia Perez' };
    padron.completarMiFicha.mockResolvedValue(ficha);
    const onCompletada = jest.fn();
    render(<CompletarFicha onCompletada={onCompletada} />);

    fireEvent.change(screen.getByLabelText('Fecha de nacimiento'), {
      target: { value: '1992-04-10' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar mis datos' }));

    await waitFor(() => expect(onCompletada).toHaveBeenCalledWith(ficha));
    expect(padron.completarMiFicha).toHaveBeenCalledWith({
      nombreCompleto: 'Lucia Perez',
      fechaNacimiento: '1992-04-10',
      telefonoContacto: null,
    });
    expect(document.cookie).not.toContain(COOKIE_NOMBRE_SUGERIDO);
  });
});
