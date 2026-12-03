import { Injectable, Logger } from '@nestjs/common';
import * as argon2 from 'argon2';

import { PasswordHasherPort } from '../../domain/ports/password-hasher.port';
import { PasswordPlana } from '../../domain/value-objects/password-plana.vo';

/**
 * Parametros Argon2id EXPLICITOS.
 *
 * Se declaran aqui en vez de confiar en los defaults de la libreria por dos
 * razones: los defaults cambian entre versiones sin avisar, y un tribunal de
 * tesis puede preguntar por que estos numeros y no otros.
 *
 * Referencia: OWASP Password Storage Cheat Sheet y RFC 9106 §4, que recomienda
 * Argon2id como opcion por defecto frente a Argon2i y Argon2d.
 */
export const PARAMETROS_ARGON2ID = {
  /** Argon2id: resistente tanto a GPU (como 2i) como a side-channel (como 2d). */
  type: argon2.argon2id,

  /** 64 MiB. El coste de memoria es lo que encarece el crackeo con GPU/ASIC. */
  memoryCost: 65536,

  /** 3 pasadas sobre la memoria. OWASP: minimo 2 con 64 MiB; 3 da margen. */
  timeCost: 3,

  /** 1 hilo. Mayor paralelismo ayuda al atacante tanto como al defensor. */
  parallelism: 1,

  /** 32 bytes de salida. */
  hashLength: 32,
} as const;

@Injectable()
export class Argon2PasswordHasherAdapter implements PasswordHasherPort {
  private readonly logger = new Logger(Argon2PasswordHasherAdapter.name);

  async hashear(password: PasswordPlana): Promise<string> {
    // argon2 genera una sal aleatoria de 16 bytes por hash automaticamente y
    // la incrusta en la cadena resultante. No se reutiliza sal entre usuarios.
    return argon2.hash(password.exponerParaHashear(), PARAMETROS_ARGON2ID);
  }

  async verificar(
    hashAlmacenado: string,
    password: PasswordPlana,
  ): Promise<boolean> {
    try {
      // argon2.verify compara en tiempo constante.
      return await argon2.verify(
        hashAlmacenado,
        password.exponerParaHashear(),
      );
    } catch (error) {
      // Hash corrupto o de un algoritmo desconocido. Devolver false —no
      // propagar— evita que un registro danado en la base se convierta en un
      // 500 que distingue ese usuario de los demas.
      this.logger.warn(
        `Hash almacenado ilegible: ${
          error instanceof Error ? error.name : 'error desconocido'
        }`,
      );
      return false;
    }
  }

  /**
   * True si el hash se creo con parametros mas debiles que los vigentes.
   * Permite re-hashear de forma transparente tras un login correcto, de modo
   * que subir el coste no obliga a resetear contrasenas (ASVS V2.4.1).
   */
  necesitaRehash(hashAlmacenado: string): boolean {
    try {
      return argon2.needsRehash(hashAlmacenado, PARAMETROS_ARGON2ID);
    } catch {
      // Si no se puede leer, se considera obsoleto por precaucion.
      return true;
    }
  }
}
