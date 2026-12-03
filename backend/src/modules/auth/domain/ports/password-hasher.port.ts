import { PasswordPlana } from '../value-objects/password-plana.vo';

export const PASSWORD_HASHER = Symbol('PASSWORD_HASHER');

/**
 * Puerto de hashing. El dominio no sabe que existe Argon2: solo que hay algo
 * capaz de hashear y de verificar.
 */
export interface PasswordHasherPort {
  hashear(password: PasswordPlana): Promise<string>;

  /**
   * DEBE ser resistente a timing attacks y DEBE devolver false —no lanzar—
   * cuando el hash almacenado esta corrupto o tiene un formato desconocido.
   */
  verificar(hashAlmacenado: string, password: PasswordPlana): Promise<boolean>;

  /**
   * Indica si un hash se creo con parametros mas debiles que los actuales, para
   * re-hashear de forma transparente tras un login correcto (ASVS V2.4.1).
   */
  necesitaRehash(hashAlmacenado: string): boolean;
}
