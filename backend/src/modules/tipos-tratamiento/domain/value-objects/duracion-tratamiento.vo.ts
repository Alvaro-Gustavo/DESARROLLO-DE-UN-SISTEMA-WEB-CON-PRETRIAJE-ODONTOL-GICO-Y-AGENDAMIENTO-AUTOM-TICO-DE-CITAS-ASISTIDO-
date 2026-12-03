import { DuracionDeTratamientoInvalidaError } from '../errors/tipos-tratamiento.errors';

/**
 * Duracion prevista de un tratamiento, en minutos enteros.
 *
 * POR QUE ES UN VALUE OBJECT Y NO UN `number`. Este dato no se limita a
 * mostrarse: es lo que determina cuanta agenda ocupa una cita de ese tipo, y la
 * agenda esta protegida por un `EXCLUDE USING gist` que rechaza solapamientos.
 * Un cero o un negativo colados hasta aqui producirian un rango
 * `tstzrange(inicio, fin)` vacio o invertido — y un rango vacio NO SOLAPA CON
 * NADA, de modo que la restriccion de exclusion dejaria pasar en silencio dos
 * citas a la misma hora. La defensa de la agenda empieza en este tipo.
 *
 * LOS LIMITES SON DE NEGOCIO, NO DE LA COLUMNA. `duracion_minutos` es
 * `SMALLINT`, que admite hasta 32.767 minutos: veintitres dias. Aceptar eso
 * seria dejar que un tratamiento bloquee la agenda de un doctor durante un mes
 * por un dedazo. El techo real es el de una sesion clinica.
 */
export class DuracionTratamiento {
  /**
   * Quince minutos es la franja mas corta que se agenda de verdad (un control,
   * una revision de ortodoncia). Por debajo, el tiempo de entrada y salida del
   * paciente supera al del acto.
   */
  static readonly MINIMO_MINUTOS = 5;

  /**
   * Ocho horas: una jornada completa. Es un techo generoso a proposito —una
   * cirugia larga cabe— pero finito, que es lo que hace que un dedazo de tres
   * cifras de mas no borre la agenda de la semana.
   */
  static readonly MAXIMO_MINUTOS = 480;

  private constructor(readonly minutos: number) {}

  static crear(minutos: number): DuracionTratamiento {
    if (!Number.isInteger(minutos)) {
      // Se rechaza el no-entero antes que el rango: "30.5" no es una duracion
      // corta ni larga, es una duracion mal expresada, y el mensaje debe
      // decirlo. Ademas cubre NaN e Infinity, que pasarian cualquier
      // comparacion de rango sin inmutarse.
      throw new DuracionDeTratamientoInvalidaError(
        'La duracion debe ser un numero entero de minutos',
      );
    }

    if (minutos < DuracionTratamiento.MINIMO_MINUTOS) {
      throw new DuracionDeTratamientoInvalidaError(
        `La duracion no puede ser menor que ${DuracionTratamiento.MINIMO_MINUTOS} minutos`,
      );
    }

    if (minutos > DuracionTratamiento.MAXIMO_MINUTOS) {
      throw new DuracionDeTratamientoInvalidaError(
        `La duracion no puede superar ${DuracionTratamiento.MAXIMO_MINUTOS} minutos (una jornada)`,
      );
    }

    return new DuracionTratamiento(minutos);
  }

  /**
   * Mapea un valor ya persistido SIN validar, igual que sus hermanos.
   *
   * Si manana se bajara el techo de 480 minutos, los tratamientos dados de alta
   * bajo el limite anterior tienen que seguir cargando: de lo contrario, endurecer
   * una regla dejaria ilegibles las citas y los presupuestos que los referencian.
   */
  static desdePersistencia(minutos: number): DuracionTratamiento {
    return new DuracionTratamiento(minutos);
  }

  equals(otra: DuracionTratamiento): boolean {
    return this.minutos === otra.minutos;
  }
}
