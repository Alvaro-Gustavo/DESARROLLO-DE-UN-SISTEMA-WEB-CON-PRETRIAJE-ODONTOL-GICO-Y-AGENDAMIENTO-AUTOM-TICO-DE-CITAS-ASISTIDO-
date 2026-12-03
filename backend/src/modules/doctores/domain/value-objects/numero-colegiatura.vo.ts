import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

/**
 * Numero de colegiatura del odontologo: su matricula ante el colegio
 * profesional.
 *
 * Es la credencial que habilita a ejercer, y la columna es UNIQUE. Eso lo
 * convierte en un identificador de negocio, no en un dato descriptivo mas.
 *
 * Politica de validacion: se normaliza y se acota la FORMA, pero no se impone
 * un patron rigido del Colegio de Odontologos de Bolivia. Un formato del mes
 * codificado aqui deja fuera al profesional colegiado en otra epoca, o
 * convalidado desde el extranjero, y el coste de ese falso rechazo —un doctor
 * que no puede darse de alta— es mayor que el de admitir una cadena rara que
 * recepcion puede corregir.
 */
export class NumeroColegiatura {
  static readonly LONGITUD_MINIMA = 3;
  /** Coincide con VARCHAR(50) de doctores.numero_colegiatura. */
  static readonly LONGITUD_MAXIMA = 50;

  /** Alfanumericos mas los separadores habituales de una matricula. */
  private static readonly FORMA_PERMITIDA = /^[A-Z0-9][A-Z0-9\-./]*[A-Z0-9]$/u;

  /** Una matricula identifica por su parte numerica; sin digitos no lo es. */
  private static readonly CONTIENE_DIGITO = /\d/u;

  private constructor(public readonly valor: string) {}

  static crear(entrada: string): NumeroColegiatura {
    // La normalizacion a MAYUSCULAS no es cosmetica, es lo que hace efectivo el
    // UNIQUE de la columna. PostgreSQL compara VARCHAR byte a byte, asi que
    // 'od-1234' y 'OD-1234' son dos valores distintos para el indice: sin
    // normalizar, el mismo doctor podria darse de alta dos veces cambiando una
    // mayuscula, y la restriccion que debia impedirlo no se enteraria.
    //
    // Se eliminan TODOS los espacios, no solo los extremos: una matricula no
    // los lleva, y "OD 1234" frente a "OD1234" volveria a partir la unicidad.
    const normalizado = entrada.replace(/\s+/gu, '').toUpperCase();

    if (normalizado.length === 0) {
      throw new ValorInvalidoError('El numero de colegiatura es obligatorio');
    }
    if (normalizado.length < NumeroColegiatura.LONGITUD_MINIMA) {
      throw new ValorInvalidoError(
        `El numero de colegiatura debe tener al menos ${NumeroColegiatura.LONGITUD_MINIMA} caracteres`,
      );
    }
    if (normalizado.length > NumeroColegiatura.LONGITUD_MAXIMA) {
      throw new ValorInvalidoError(
        `El numero de colegiatura no puede exceder ${NumeroColegiatura.LONGITUD_MAXIMA} caracteres`,
      );
    }
    if (!NumeroColegiatura.FORMA_PERMITIDA.test(normalizado)) {
      throw new ValorInvalidoError(
        'El numero de colegiatura solo admite letras, digitos y los separadores - . /',
      );
    }
    if (!NumeroColegiatura.CONTIENE_DIGITO.test(normalizado)) {
      throw new ValorInvalidoError(
        'El numero de colegiatura debe contener al menos un digito',
      );
    }

    return new NumeroColegiatura(normalizado);
  }

  /**
   * Reconstruye desde la base sin revalidar, por el mismo motivo que
   * FechaNacimiento.desdePersistencia: una fila escrita por una carga
   * historica, o bajo una version anterior de estas reglas, tiene que poder
   * LEERSE. Si este metodo validara, endurecer manana el formato volveria
   * ilegibles a los doctores ya registrados, imposibles incluso de corregir.
   */
  static desdePersistencia(valor: string): NumeroColegiatura {
    return new NumeroColegiatura(valor);
  }

  equals(otro: NumeroColegiatura): boolean {
    return this.valor === otro.valor;
  }

  toString(): string {
    return this.valor;
  }
}
