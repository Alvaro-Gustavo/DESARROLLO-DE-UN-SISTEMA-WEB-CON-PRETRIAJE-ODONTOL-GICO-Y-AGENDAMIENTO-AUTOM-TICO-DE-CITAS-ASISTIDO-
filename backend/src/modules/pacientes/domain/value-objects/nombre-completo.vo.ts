import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

/**
 * Nombre completo del paciente.
 *
 * Politica de validacion: se acota la LONGITUD y se rechazan los caracteres
 * invisibles, pero NO se restringe el alfabeto. Un patron tipo /^[a-zA-Z ]+$/
 * rechazaria apellidos perfectamente reales —Quispe Ch'uqi, D'Angelo,
 * Nunez-Vaca— y dejaria a pacientes fuera del sistema por como se apellidan,
 * que es un fallo peor que el que pretende evitar.
 *
 * La defensa contra inyeccion no es la lista blanca de entrada: es la consulta
 * parametrizada en la base (Prisma) y el escapado en el punto de salida
 * (ASVS V5.3.3). Aqui solo se impide lo que no puede formar parte de un nombre.
 */
export class NombreCompleto {
  static readonly LONGITUD_MINIMA = 2;
  /** Coincide con VARCHAR(200) de pacientes.nombre_completo. */
  static readonly LONGITUD_MAXIMA = 200;

  /**
   * Caracteres invisibles: categoria Cc (control, incluidos \n y \r) y Cf
   * (formato, incluidos los overrides bidireccionales tipo U+202E).
   *
   * Los Cc fuera porque un salto de linea en un nombre permite partir en dos
   * una linea de log y falsear un registro de auditoria (log injection,
   * ASVS V7.3.1). Los Cf fuera porque U+202E invierte el sentido de lectura y
   * deja que dos pacientes distintos se muestren identicos en pantalla al
   * validar un consentimiento.
   *
   * El coste: los Cf incluyen ZWJ/ZWNJ, necesarios en persa o en escrituras
   * indias. Aceptable para una clinica en Bolivia; si el sistema se
   * internacionaliza, esta es la linea a revisar.
   */
  private static readonly CARACTERES_INVISIBLES = /[\p{Cc}\p{Cf}]/u;

  /** Un nombre tiene al menos una letra en algun alfabeto. "123" no lo es. */
  private static readonly CONTIENE_LETRA = /\p{L}/u;

  private constructor(public readonly valor: string) {}

  static crear(entrada: string): NombreCompleto {
    // El ORDEN de estos tres pasos importa, y una prueba lo fijo:
    //
    //   1. trim, que se lleva el salto de linea de un copiar y pegar.
    //   2. rechazar invisibles, ANTES de tocar los espacios.
    //   3. NFC y colapso de espacios interiores.
    //
    // Si el colapso fuese antes del paso 2, "Ana\nadmin" se convertiria en
    // "Ana admin" y entraria como valido. El valor almacenado seria inocuo,
    // pero el sistema habria aceptado en silencio una entrada que intentaba
    // partir una linea de log, y lo que no se rechaza no se detecta.
    const recortado = entrada.trim();

    if (NombreCompleto.CARACTERES_INVISIBLES.test(recortado)) {
      throw new ValorInvalidoError('El nombre contiene caracteres no validos');
    }

    // NFC: "Jose" con tilde puede llegar como 'e' + acento combinante o como
    // el caracter precompuesto. Son dos cadenas distintas byte a byte que el
    // usuario ve iguales; sin normalizar, buscar por nombre no encontraria al
    // paciente que se guardo con la otra forma.
    const normalizado = recortado.normalize('NFC').replace(/\s+/gu, ' ');

    if (normalizado.length < NombreCompleto.LONGITUD_MINIMA) {
      throw new ValorInvalidoError(
        `El nombre debe tener al menos ${NombreCompleto.LONGITUD_MINIMA} caracteres`,
      );
    }
    if (normalizado.length > NombreCompleto.LONGITUD_MAXIMA) {
      throw new ValorInvalidoError(
        `El nombre no puede exceder ${NombreCompleto.LONGITUD_MAXIMA} caracteres`,
      );
    }
    if (!NombreCompleto.CONTIENE_LETRA.test(normalizado)) {
      throw new ValorInvalidoError('El nombre debe contener al menos una letra');
    }

    return new NombreCompleto(normalizado);
  }

  equals(otro: NombreCompleto): boolean {
    return this.valor === otro.valor;
  }

  toString(): string {
    return this.valor;
  }
}
