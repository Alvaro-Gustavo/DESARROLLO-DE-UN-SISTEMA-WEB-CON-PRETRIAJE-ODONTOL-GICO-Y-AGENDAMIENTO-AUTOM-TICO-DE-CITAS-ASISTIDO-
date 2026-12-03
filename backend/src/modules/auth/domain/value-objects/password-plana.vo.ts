import { ValorInvalidoError } from '../errors/auth.errors';

/**
 * Contrasena en claro, solo durante el tiempo que vive en memoria antes de
 * hashearse. Nunca se persiste ni se serializa.
 *
 * La politica sigue NIST SP 800-63B y ASVS V2.1: longitud por encima de
 * composicion. Exigir "una mayuscula, un numero y un simbolo" produce
 * contrasenas como "Password1!" — cumple la regla y es trivial de romper.
 * Una frase larga es mas fuerte y mas facil de recordar.
 */
export class PasswordPlana {
  static readonly LONGITUD_MINIMA = 12;
  static readonly LONGITUD_MAXIMA = 128; // evita DoS por hashing de entradas enormes

  private constructor(private readonly valor: string) {}

  static crear(entrada: string): PasswordPlana {
    if (entrada.length < PasswordPlana.LONGITUD_MINIMA) {
      throw new ValorInvalidoError(
        `La contrasena debe tener al menos ${PasswordPlana.LONGITUD_MINIMA} caracteres`,
      );
    }
    if (entrada.length > PasswordPlana.LONGITUD_MAXIMA) {
      throw new ValorInvalidoError(
        `La contrasena no puede exceder ${PasswordPlana.LONGITUD_MAXIMA} caracteres`,
      );
    }
    if (entrada.trim().length === 0) {
      throw new ValorInvalidoError('La contrasena no puede ser solo espacios');
    }

    return new PasswordPlana(entrada);
  }

  /** Unico punto de salida del valor: lo consume el hasher y nadie mas. */
  exponerParaHashear(): string {
    return this.valor;
  }

  /** Evita que aparezca en logs, trazas o JSON.stringify por accidente. */
  toString(): string {
    return '[PasswordPlana]';
  }

  toJSON(): string {
    return '[PasswordPlana]';
  }
}
