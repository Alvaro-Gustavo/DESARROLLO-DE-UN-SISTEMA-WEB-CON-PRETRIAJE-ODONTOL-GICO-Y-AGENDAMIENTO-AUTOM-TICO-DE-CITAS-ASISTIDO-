import { ValorInvalidoError } from '../errors/auth.errors';

/**
 * Email como value object: se valida al construirse, de modo que un Email
 * existente es necesariamente valido. El resto del dominio no vuelve a comprobar.
 *
 * La columna en PostgreSQL es CITEXT (case-insensitive), asi que aqui se
 * normaliza a minusculas para que la igualdad en memoria coincida con la
 * igualdad en la base.
 */
export class Email {
  private static readonly PATRON = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  private static readonly LONGITUD_MAXIMA = 254; // RFC 5321

  private constructor(public readonly valor: string) {}

  static crear(entrada: string): Email {
    const normalizado = entrada.trim().toLowerCase();

    if (normalizado.length === 0) {
      throw new ValorInvalidoError('El email no puede estar vacio');
    }
    if (normalizado.length > Email.LONGITUD_MAXIMA) {
      throw new ValorInvalidoError(
        `El email excede ${Email.LONGITUD_MAXIMA} caracteres`,
      );
    }
    if (!Email.PATRON.test(normalizado)) {
      throw new ValorInvalidoError('El formato del email no es valido');
    }

    return new Email(normalizado);
  }

  equals(otro: Email): boolean {
    return this.valor === otro.valor;
  }

  toString(): string {
    return this.valor;
  }
}
