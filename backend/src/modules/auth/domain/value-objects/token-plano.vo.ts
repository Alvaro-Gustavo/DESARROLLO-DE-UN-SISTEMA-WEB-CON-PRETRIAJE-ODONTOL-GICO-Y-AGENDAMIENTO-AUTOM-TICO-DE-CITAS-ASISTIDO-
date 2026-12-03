import { ValorInvalidoError } from '../errors/auth.errors';

/**
 * Refresh token en claro, solo durante el tiempo que vive en memoria antes de
 * hashearse. Nunca se persiste: en la base se guarda unicamente su hash.
 *
 * Mismo criterio que PasswordPlana: el valor tiene un unico punto de salida y
 * las serializaciones estan neutralizadas para que no se filtre por accidente.
 */
export class TokenPlano {
  /** 32 bytes en hexadecimal = 64 caracteres. Ver TokenServicePort. */
  static readonly LONGITUD_ESPERADA = 64;

  private constructor(private readonly valor: string) {}

  static crear(entrada: string): TokenPlano {
    if (typeof entrada !== 'string' || entrada.length === 0) {
      throw new ValorInvalidoError('El token no puede estar vacio');
    }
    if (!/^[0-9a-f]+$/.test(entrada)) {
      throw new ValorInvalidoError('El token debe ser hexadecimal en minusculas');
    }
    if (entrada.length !== TokenPlano.LONGITUD_ESPERADA) {
      throw new ValorInvalidoError(
        `El token debe tener ${TokenPlano.LONGITUD_ESPERADA} caracteres`,
      );
    }

    return new TokenPlano(entrada);
  }

  /** Unico punto de salida del valor: lo consumen el hasher y la cookie. */
  exponer(): string {
    return this.valor;
  }

  /**
   * Neutraliza las dos vias por las que un valor se filtra sin querer:
   *
   *   console.log(token)        -> invoca toString()  -> '[TokenPlano]'
   *   `${token}`                -> invoca toString()  -> '[TokenPlano]'
   *   JSON.stringify({ token }) -> invoca toJSON()    -> '"[TokenPlano]"'
   *   logger.log({ token })     -> serializa con JSON -> '[TokenPlano]'
   *
   * El campo `valor` es `private`, asi que tampoco aparece en el objeto para
   * quien lo recorra con Object.keys() desde TypeScript. Nota honesta: en
   * JavaScript en tiempo de ejecucion `private` no es una barrera real, y una
   * inspeccion profunda del objeto (util.inspect con depth alto, un debugger)
   * si podria alcanzarlo. Esto cubre el descuido, no al atacante con acceso al
   * proceso.
   */
  toString(): string {
    return '[TokenPlano]';
  }

  toJSON(): string {
    return '[TokenPlano]';
  }
}
