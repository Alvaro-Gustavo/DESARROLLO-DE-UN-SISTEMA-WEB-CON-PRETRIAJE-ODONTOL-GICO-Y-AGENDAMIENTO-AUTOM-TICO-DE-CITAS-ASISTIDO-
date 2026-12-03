import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

/**
 * Telefono de contacto. Opcional en el modelo: la columna admite NULL, asi que
 * la ausencia se representa con `null` en la entidad y este VO solo existe
 * cuando hay un numero.
 *
 * No se valida contra el plan de numeracion boliviano ni se exige E.164. Un
 * paciente puede dar un fijo de La Paz, un movil, un numero con extension o un
 * internacional, y rechazar el que no encaje en el formato del mes solo
 * consigue que en recepcion escriban el numero en el campo de nombre. Se
 * comprueba lo que de verdad importa: que tenga digitos suficientes para ser
 * un telefono y que quepa en la columna.
 */
export class TelefonoContacto {
  /** Coincide con VARCHAR(20) de pacientes.telefono_contacto. */
  static readonly LONGITUD_MAXIMA = 20;
  /** Un fijo boliviano sin prefijo son 7 digitos; es el minimo util. */
  static readonly DIGITOS_MINIMOS = 7;
  /** Maximo de E.164, prefijo de pais incluido. */
  static readonly DIGITOS_MAXIMOS = 15;

  /** Digitos y los separadores habituales al dictar un numero. */
  private static readonly FORMA_PERMITIDA = /^[+()\-\s\d]+$/;

  private constructor(public readonly valor: string) {}

  static crear(entrada: string): TelefonoContacto {
    const normalizado = entrada.trim().replace(/\s+/gu, ' ');

    if (normalizado.length === 0) {
      // Un telefono vacio no es un telefono: quien no tenga numero debe
      // guardar null, no una cadena en blanco. Distinguir "no tiene" de
      // "tiene, y es una cadena vacia" evita que el listado muestre un campo
      // de contacto que parece relleno y no lo esta.
      throw new ValorInvalidoError('El telefono no puede estar vacio');
    }
    if (normalizado.length > TelefonoContacto.LONGITUD_MAXIMA) {
      throw new ValorInvalidoError(
        `El telefono no puede exceder ${TelefonoContacto.LONGITUD_MAXIMA} caracteres`,
      );
    }
    if (!TelefonoContacto.FORMA_PERMITIDA.test(normalizado)) {
      throw new ValorInvalidoError(
        'El telefono solo admite digitos y los separadores + - ( )',
      );
    }

    const digitos = (normalizado.match(/\d/gu) ?? []).length;
    if (digitos < TelefonoContacto.DIGITOS_MINIMOS) {
      throw new ValorInvalidoError(
        `El telefono debe tener al menos ${TelefonoContacto.DIGITOS_MINIMOS} digitos`,
      );
    }
    if (digitos > TelefonoContacto.DIGITOS_MAXIMOS) {
      throw new ValorInvalidoError(
        `El telefono no puede tener mas de ${TelefonoContacto.DIGITOS_MAXIMOS} digitos`,
      );
    }

    return new TelefonoContacto(normalizado);
  }

  equals(otro: TelefonoContacto): boolean {
    return this.valor === otro.valor;
  }

  toString(): string {
    return this.valor;
  }
}
