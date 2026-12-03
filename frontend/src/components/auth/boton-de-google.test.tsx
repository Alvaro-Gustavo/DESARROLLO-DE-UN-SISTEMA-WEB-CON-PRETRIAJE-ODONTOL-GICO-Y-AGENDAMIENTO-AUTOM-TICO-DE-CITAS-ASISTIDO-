import { render, screen } from '@testing-library/react';

import { AvisoDeGoogle } from './aviso-de-google';
import { BotonDeGoogle } from './boton-de-google';
import { AccesoConFacebook } from './facebook';

/*
  QUE SE PRUEBA: el boton es un ENLACE a `/auth/google` (la redireccion OAuth
  la hace el backend) y permanece deshabilitado si el servicio no está disponible.
  Y el aviso traduce el `?error=` con que vuelve Google.

  `jest.mock` con ruta RELATIVA: next/jest resuelve `@/` al compilar.
*/

jest.mock('../../lib/http/cliente', () => ({ api: { get: jest.fn() } }));
let parametros = new URLSearchParams();
jest.mock('next/navigation', () => ({ useSearchParams: () => parametros }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { api } = require('../../lib/http/cliente') as { api: { get: jest.Mock } };

describe('BotonDeGoogle', () => {
  it('con Google activo: enlace a /auth/google, sin JavaScript de por medio', async () => {
    api.get.mockResolvedValue({ habilitado: true });

    render(<BotonDeGoogle />);

    const enlace = await screen.findByRole('link', {
      name: 'Continuar con Google',
    });
    expect(enlace).toHaveAttribute('href', '/auth/google');
    expect(api.get).toHaveBeenCalledWith('/auth/google/estado', expect.anything());
  });

  it('sin Google configurado informa que el acceso está deshabilitado', async () => {
    api.get.mockResolvedValue({ habilitado: false });
    render(<BotonDeGoogle />);

    expect(await screen.findByRole('button', { name: 'Continuar con Google' })).toBeDisabled();
  });

  it('si no se puede consultar el estado, falla cerrado', async () => {
    api.get.mockRejectedValue(new Error('red'));

    render(<BotonDeGoogle />);

    await screen.findByText('No pudimos comprobar la disponibilidad de Google.');
    expect(screen.getByRole('button', { name: 'Continuar con Google' })).toBeDisabled();
  });
});

describe('AccesoConFacebook', () => {
  it('enlaza al acceso OAuth cuando Facebook está habilitado', async () => {
    api.get.mockResolvedValue({ facebook: true });
    render(<AccesoConFacebook />);

    const enlace = await screen.findByRole('link', { name: 'Continuar con Facebook' });
    expect(enlace).toHaveAttribute('href', '/auth/facebook');
  });

  it('muestra el botón deshabilitado cuando Facebook no está configurado', async () => {
    api.get.mockResolvedValue({ facebook: false });
    render(<AccesoConFacebook />);

    await screen.findByText('Facebook no está configurado en este entorno.');
    expect(screen.getByRole('button', { name: 'Continuar con Facebook' })).toBeDisabled();
  });
});

describe('AvisoDeGoogle', () => {
  it('traduce el motivo con que vuelve Google', () => {
    parametros = new URLSearchParams('error=google-cuenta-bloqueada');

    render(<AvisoDeGoogle />);

    expect(screen.getByRole('alert')).toHaveTextContent(/bloqueada temporalmente/);
  });

  it('un codigo desconocido muestra el mensaje generico, no el codigo', () => {
    parametros = new URLSearchParams('error=google-algo-nuevo');

    render(<AvisoDeGoogle />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'No se pudo iniciar sesion con Google',
    );
  });

  it('sin error de Google no pinta nada', () => {
    parametros = new URLSearchParams('');

    const { container } = render(<AvisoDeGoogle />);

    expect(container).toBeEmptyDOMElement();
  });
});
