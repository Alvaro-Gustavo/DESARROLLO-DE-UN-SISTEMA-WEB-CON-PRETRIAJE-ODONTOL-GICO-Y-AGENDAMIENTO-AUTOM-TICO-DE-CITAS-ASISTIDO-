import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { FormularioSegundoFactor } from './formulario-segundo-factor';

/*
  QUE SE PRUEBA: el segundo paso del login envia el codigo a
  `/auth/mfa/verificar` (el token intermedio va en su cookie HttpOnly, no aqui),
  no deja enviar un formato imposible y, si el backend lo rechaza, muestra el
  error y limpia el campo para el siguiente intento.
*/

jest.mock('../../lib/http/cliente', () => ({ api: { post: jest.fn() } }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { api } = require('../../lib/http/cliente') as { api: { post: jest.Mock } };

describe('FormularioSegundoFactor', () => {
  beforeEach(() => api.post.mockReset());

  it('seis digitos: los envia y avisa de que se verifico', async () => {
    api.post.mockResolvedValue({ accessToken: 'x' });
    const onVerificado = jest.fn();

    render(<FormularioSegundoFactor onVerificado={onVerificado} onVolver={jest.fn()} />);

    fireEvent.change(screen.getByLabelText('Codigo de verificacion'), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Verificar y entrar/ }));

    await waitFor(() => expect(onVerificado).toHaveBeenCalled());
    expect(api.post).toHaveBeenCalledWith('/auth/mfa/verificar', { codigo: '123456' });
  });

  it('con un formato imposible el boton no se habilita', () => {
    render(<FormularioSegundoFactor onVerificado={jest.fn()} onVolver={jest.fn()} />);

    fireEvent.change(screen.getByLabelText('Codigo de verificacion'), {
      target: { value: '12a' },
    });

    expect(screen.getByRole('button', { name: /Verificar y entrar/ })).toBeDisabled();
  });

  it('codigo rechazado: muestra el error y vacia el campo', async () => {
    api.post.mockRejectedValue(new Error('Codigo de verificacion invalido'));
    const onVerificado = jest.fn();

    render(<FormularioSegundoFactor onVerificado={onVerificado} onVolver={jest.fn()} />);

    const campo = screen.getByLabelText('Codigo de verificacion');
    fireEvent.change(campo, { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: /Verificar y entrar/ }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(campo).toHaveValue('');
    expect(onVerificado).not.toHaveBeenCalled();
  });

  it('acepta un codigo de recuperacion al cambiar de modo', async () => {
    api.post.mockResolvedValue({ accessToken: 'x' });
    const onVerificado = jest.fn();

    render(<FormularioSegundoFactor onVerificado={onVerificado} onVolver={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Usar un codigo de recuperacion' }));
    fireEvent.change(screen.getByLabelText('Codigo de recuperacion'), {
      target: { value: 'ABCDE-FGHJK' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Verificar y entrar/ }));

    await waitFor(() => expect(onVerificado).toHaveBeenCalled());
    expect(api.post).toHaveBeenCalledWith('/auth/mfa/verificar', { codigo: 'ABCDE-FGHJK' });
  });
});
