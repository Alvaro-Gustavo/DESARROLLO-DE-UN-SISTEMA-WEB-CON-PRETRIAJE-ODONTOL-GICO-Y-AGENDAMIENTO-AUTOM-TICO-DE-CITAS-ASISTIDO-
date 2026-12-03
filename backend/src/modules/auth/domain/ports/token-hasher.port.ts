import { TokenPlano } from '../value-objects/token-plano.vo';

export const TOKEN_HASHER = Symbol('TOKEN_HASHER');

/**
 * Puerto de hashing de refresh tokens.
 *
 * Separado de PasswordHasherPort a proposito: son problemas distintos. Una
 * contrasena la elige un humano, tiene poca entropia y exige un hash lento
 * (Argon2id). Un refresh token lo genera el servidor con 256 bits de entropia
 * criptografica, asi que un hash rapido basta — y conviene, porque se verifica
 * en cada renovacion.
 */
export interface TokenHasherPort {
  hashear(token: TokenPlano): string;
}
