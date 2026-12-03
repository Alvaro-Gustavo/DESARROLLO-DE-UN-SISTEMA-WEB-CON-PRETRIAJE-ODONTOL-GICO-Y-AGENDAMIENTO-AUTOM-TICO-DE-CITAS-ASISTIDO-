/*
  EL ADAPTADOR, CON `otplib` MOCKEADO.

  No se prueba la criptografia de RFC 6238 —eso es de la libreria y tiene sus
  propios vectores—, sino lo que este archivo decide: la ventana de tolerancia,
  el emisor de la URI y que un fallo de la libreria no se convierta en un 500.
*/
const checkDelta = jest.fn();
const keyuri = jest.fn();
const generateSecret = jest.fn();
const clonarVerificador = jest.fn(() => ({ checkDelta }));
const clone = jest.fn(() => ({ clone: clonarVerificador, keyuri, generateSecret }));

jest.mock('otplib', () => ({ authenticator: { clone } }));
jest.mock('qrcode', () => ({
  toDataURL: jest.fn(() => Promise.resolve('data:image/png;base64,QR')),
}));

import { OtplibTotpAdapter } from './otplib-totp.adapter';

describe('OtplibTotpAdapter (otplib mockeado)', () => {
  beforeEach(() => {
    checkDelta.mockReset();
    keyuri.mockReset();
    generateSecret.mockReset();
  });

  it('configura una ventana de UN paso: ±30 s de deriva, no minutos', () => {
    new OtplibTotpAdapter();

    expect(clone).toHaveBeenCalledWith({ window: 1 });
  });

  it('verificar delega en otplib y devuelve su veredicto', () => {
    const totp = new OtplibTotpAdapter();
    const reloj = jest.spyOn(Date, 'now').mockReturnValue(90_000);
    checkDelta.mockReturnValueOnce(-1).mockReturnValueOnce(null);

    expect(totp.verificar('123456', 'SECRETO')).toBe(2);
    expect(totp.verificar('654321', 'SECRETO')).toBeNull();
    expect(checkDelta).toHaveBeenNthCalledWith(1, '123456', 'SECRETO');
    reloj.mockRestore();
  });

  it('un secreto corrupto que hace lanzar a otplib es «codigo invalido», no un 500', () => {
    const totp = new OtplibTotpAdapter();
    checkDelta.mockImplementation(() => {
      throw new Error('Invalid base32');
    });

    expect(totp.verificar('123456', '!!!')).toBeNull();
  });

  it('la URI de alta lleva el emisor Duodent y la cuenta', () => {
    const totp = new OtplibTotpAdapter();
    keyuri.mockReturnValue('otpauth://totp/Duodent:ana%40clinica.bo?secret=S');

    const uri = totp.uriDeAlta('ana@clinica.bo', 'S');

    expect(keyuri).toHaveBeenCalledWith('ana@clinica.bo', 'Duodent', 'S');
    expect(uri.startsWith('otpauth://totp/')).toBe(true);
  });

  it('el QR se devuelve como data URL para un <img>', async () => {
    const totp = new OtplibTotpAdapter();

    await expect(totp.imagenQr('otpauth://totp/x')).resolves.toMatch(
      /^data:image\/png;base64,/,
    );
  });
});
