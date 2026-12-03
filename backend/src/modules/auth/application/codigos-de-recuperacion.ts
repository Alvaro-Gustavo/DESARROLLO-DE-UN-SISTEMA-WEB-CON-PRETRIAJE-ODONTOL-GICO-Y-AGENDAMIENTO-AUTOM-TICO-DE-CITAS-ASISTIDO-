import { createHash, randomInt } from 'node:crypto';

/**
 * Codigos de recuperacion del MFA: la salida de emergencia si se pierde el
 * telefono. Se entregan UNA vez al activar y solo se guarda su SHA-256.
 *
 * SHA-256 Y NO ARGON2, como los refresh tokens y no como las contrasenas: cada
 * codigo tiene ~50 bits de azar (10 simbolos de 32), asi que no hay diccionario
 * que recorrer y un hash lento solo encareceria cada login de recuperacion.
 */

/** Sin 0/O ni 1/I/L: se copian a mano desde un papel. */
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LONGITUD = 10;
export const CANTIDAD_DE_CODIGOS = 10;

/** Formato de entrega: `ABCDE-FGHJK`. */
export function generarCodigosDeRecuperacion(): string[] {
  return Array.from({ length: CANTIDAD_DE_CODIGOS }, () => {
    let codigo = '';
    for (let i = 0; i < LONGITUD; i += 1) {
      codigo += ALFABETO[randomInt(ALFABETO.length)];
    }
    return `${codigo.slice(0, 5)}-${codigo.slice(5)}`;
  });
}

/**
 * Normaliza (mayusculas, sin guiones ni espacios) y hashea. La misma funcion al
 * guardar y al comprobar, para que «abcde fghjk» y «ABCDE-FGHJK» coincidan.
 */
export function hashearCodigoDeRecuperacion(codigo: string): string {
  const normalizado = codigo.toUpperCase().replace(/[\s-]/g, '');
  return createHash('sha256').update(normalizado, 'utf8').digest('hex');
}

/** Seis digitos: un TOTP. Cualquier otra cosa se intenta como recuperacion. */
export function esCodigoTotp(codigo: string): boolean {
  return /^\d{6}$/.test(codigo);
}
