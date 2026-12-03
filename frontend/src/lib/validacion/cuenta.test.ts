import { errorDeEmail, errorDePassword } from './cuenta';

describe('errorDePassword', () => {
  it('acepta una frase de 12 caracteres sin exigir simbolos ni mayusculas', () => {
    expect(errorDePassword('frase larga!')).toBeUndefined();
    expect(errorDePassword('una frase sin mayusculas')).toBeUndefined();
  });

  it('rechaza 11 caracteres: el limite es el mismo que el del backend', () => {
    expect(errorDePassword('a'.repeat(11))).toMatch(/al menos 12/);
  });

  it('rechaza mas de 128 caracteres', () => {
    expect(errorDePassword('a'.repeat(129))).toMatch(/128/);
  });

  it('rechaza una contrasena hecha solo de espacios aunque sea larga', () => {
    expect(errorDePassword(' '.repeat(20))).toBeDefined();
  });
});

describe('errorDeEmail', () => {
  it('acepta un correo valido con espacios alrededor', () => {
    expect(errorDeEmail('  persona@duodent.test ')).toBeUndefined();
  });

  it.each(['', 'sin-arroba', 'a@b', 'dos @espacios.com'])(
    'rechaza %p',
    (email) => {
      expect(errorDeEmail(email)).toBeDefined();
    },
  );
});
