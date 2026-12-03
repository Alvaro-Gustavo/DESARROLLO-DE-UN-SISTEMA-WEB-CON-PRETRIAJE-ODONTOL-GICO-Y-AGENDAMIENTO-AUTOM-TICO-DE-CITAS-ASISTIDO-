import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';

import { TokenHasherPort } from '../../domain/ports/token-hasher.port';
import { TokenPlano } from '../../domain/value-objects/token-plano.vo';

/**
 * Hashing de refresh tokens con SHA-256.
 *
 * Por que SHA-256 aqui y Argon2id para las contrasenas:
 *
 * Argon2id es lento A PROPOSITO. Su coste en tiempo y memoria existe para que
 * un atacante que roba la tabla de usuarios no pueda probar millones de
 * contrasenas por segundo. Eso tiene sentido porque una contrasena la elige un
 * humano: su entropia real ronda los 30-40 bits y es enumerable.
 *
 * Un refresh token no lo elige nadie. Lo genera el servidor con
 * crypto.randomBytes(32): 256 bits de entropia criptografica, un espacio de
 * 2^115 veces el de una contrasena fuerte. No hay diccionario que recorrer ni
 * fuerza bruta viable, asi que el coste artificial de Argon2id no compraria
 * seguridad — solo latencia en cada renovacion de sesion, y una superficie de
 * denegacion de servicio, ya que Argon2id reserva memoria por llamada.
 *
 * Lo que si hace falta es no guardar el token en claro: si alguien lee la
 * tabla `refresh_tokens`, debe encontrar hashes inservibles, no tokens
 * utilizables. Para eso SHA-256 basta y sobra (ASVS V3.2.2: los tokens de
 * sesion se almacenan hasheados).
 *
 * Sin sal, y es deliberado: la sal defiende contra rainbow tables, que atacan
 * entradas de baja entropia. Con 256 bits aleatorios no existe tal tabla.
 * Ademas el hash debe ser determinista para poder buscar por el en una columna
 * indexada, cosa que una sal por fila impediria.
 */
@Injectable()
export class CryptoTokenHasher implements TokenHasherPort {
  hashear(token: TokenPlano): string {
    return createHash('sha256').update(token.exponer(), 'utf8').digest('hex');
  }
}
