import 'reflect-metadata';

import { validarEntorno } from './env.validation';

/*
  QUE SE PRUEBA: que las variables OPCIONALES del login con Google y del correo
  no impiden arrancar cuando vienen vacias (asi las deja el .env.example), y
  que si traen valor, su formato se valida.
*/

const BASE = {
  NODE_ENV: 'test',
  PORT: '3000',
  DATABASE_URL: 'postgresql://u:p@127.0.0.1:5433/duodent_test',
  JWT_SECRET: 'x'.repeat(40),
  JWT_ACCESS_TTL_SEGUNDOS: '900',
  JWT_REFRESH_TTL_SEGUNDOS: '604800',
  CIFRADO_CLAVE_MAESTRA: 'a'.repeat(64),
};

describe('validarEntorno — Google OAuth y SMTP', () => {
  it('arranca con los huecos vacios del .env.example', () => {
    expect(() =>
      validarEntorno({
        ...BASE,
        GOOGLE_CLIENT_ID: '',
        GOOGLE_CLIENT_SECRET: '',
        GOOGLE_CALLBACK_URL: '',
        SMTP_HOST: '',
        SMTP_PORT: '',
        SMTP_SEGURO: '',
        SMTP_USUARIO: '',
        SMTP_CONTRASENA: '',
        URL_PUBLICA_FRONTEND: '',
      }),
    ).not.toThrow();
  });

  it('arranca sin ninguna de ellas', () => {
    expect(() => validarEntorno(BASE)).not.toThrow();
  });

  it('acepta una configuracion completa', () => {
    expect(() =>
      validarEntorno({
        ...BASE,
        GOOGLE_CALLBACK_URL: 'http://localhost:3001/auth/google/callback',
        SMTP_HOST: 'smtp.resend.com',
        SMTP_PORT: '465',
        SMTP_SEGURO: 'true',
        URL_PUBLICA_FRONTEND: 'https://portal.duodent.bo',
      }),
    ).not.toThrow();
  });

  it.each([
    ['GOOGLE_CALLBACK_URL', 'auth/google/callback'],
    ['URL_PUBLICA_FRONTEND', 'portal.duodent.bo'],
    ['SMTP_PORT', '99999'],
    ['SMTP_SEGURO', 'si'],
  ])('rechaza %s=%s', (clave, valor) => {
    expect(() => validarEntorno({ ...BASE, [clave]: valor })).toThrow(clave);
  });
});
