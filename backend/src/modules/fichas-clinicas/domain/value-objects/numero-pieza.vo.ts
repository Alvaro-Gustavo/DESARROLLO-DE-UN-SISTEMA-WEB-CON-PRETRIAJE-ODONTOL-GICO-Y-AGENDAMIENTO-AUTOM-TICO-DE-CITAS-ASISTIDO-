import { NumeroPiezaFdiInvalidoError } from '../errors/fichas-clinicas.errors';

/**
 * Numero de pieza dental en notacion FDI (ISO 3950).
 *
 * LA REGLA NO ES UN RANGO, Y ESE ES TODO EL PUNTO. FDI numera cada pieza con dos
 * digitos: el primero es el cuadrante (1 a 4) y el segundo la posicion dentro
 * del cuadrante (1 a 8, del incisivo central al tercer molar). De ahi salen
 * cuatro bloques disjuntos:
 *
 *   11-18  cuadrante 1 (superior derecho)
 *   21-28  cuadrante 2 (superior izquierdo)
 *   31-38  cuadrante 3 (inferior izquierdo)
 *   41-48  cuadrante 4 (inferior derecho)
 *
 * Escribirlo como `BETWEEN 11 AND 48` —que es lo que hacia el DDL original—
 * acepta 19, 20, 29, 30, 39 y 40, que no corresponden a ninguna pieza dental.
 * Es el hallazgo H-07 de la auditoria estructural del DDL, corregido alli en el
 * CHECK `chk_numero_pieza_fdi` y replicado aqui.
 *
 * POR QUE SE VALIDA EN LOS DOS SITIOS. El CHECK de la base es la garantia; este
 * value object es el que da un mensaje util y falla antes de abrir una
 * transaccion. Mismo reparto que RangoHorario frente al CHECK del rango horario
 * en Citas: el motor tiene la ultima palabra, el dominio tiene la primera.
 *
 * Solo cubre DENTICION PERMANENTE. Los cuadrantes 5 a 8 de la denticion temporal
 * (51-55, 61-65, 71-75, 81-85) quedan fuera porque el CHECK de la base tampoco
 * los admite: aceptarlos aqui produciria un 500 al insertar en vez de un 400 al
 * validar. Ampliarlo es una migracion, no un cambio de este archivo.
 */
export class NumeroPieza {
  /** Cuadrantes validos de denticion permanente. */
  private static readonly CUADRANTES = [1, 2, 3, 4] as const;
  /** Posiciones validas dentro de un cuadrante: incisivo central -> tercer molar. */
  private static readonly POSICION_MINIMA = 1;
  private static readonly POSICION_MAXIMA = 8;

  private constructor(readonly valor: number) {}

  static crear(valor: number): NumeroPieza {
    if (!Number.isInteger(valor)) {
      throw new NumeroPiezaFdiInvalidoError(valor);
    }

    const cuadrante = Math.floor(valor / 10);
    const posicion = valor % 10;

    const cuadranteValido = (NumeroPieza.CUADRANTES as readonly number[]).includes(
      cuadrante,
    );
    const posicionValida =
      posicion >= NumeroPieza.POSICION_MINIMA &&
      posicion <= NumeroPieza.POSICION_MAXIMA;

    if (!cuadranteValido || !posicionValida) {
      throw new NumeroPiezaFdiInvalidoError(valor);
    }

    return new NumeroPieza(valor);
  }

  /**
   * Mapea una fila existente SIN revalidar.
   *
   * Igual que en Citas: si manana se ampliara la notacion admitida, las filas
   * escritas bajo la regla anterior tienen que seguir siendo legibles. Una
   * validacion en lectura convertiria un endurecimiento de reglas en una
   * perdida de historial clinico.
   */
  static desdePersistencia(valor: number): NumeroPieza {
    return new NumeroPieza(valor);
  }

  /** 1 a 4. Superior derecho, superior izquierdo, inferior izquierdo, inferior derecho. */
  cuadrante(): number {
    return Math.floor(this.valor / 10);
  }

  /** 1 a 8, del incisivo central al tercer molar. */
  posicion(): number {
    return this.valor % 10;
  }

  esSuperior(): boolean {
    return this.cuadrante() === 1 || this.cuadrante() === 2;
  }

  equals(otra: NumeroPieza): boolean {
    return this.valor === otra.valor;
  }
}

/**
 * Las 32 piezas permanentes, en orden de cuadrante y posicion.
 *
 * Se deriva de la misma regla que valida `crear`, en vez de escribirse a mano:
 * una lista literal seria una segunda definicion de la notacion FDI que podria
 * divergir de la primera sin que nada avisara.
 */
export const PIEZAS_PERMANENTES: readonly number[] = [1, 2, 3, 4].flatMap(
  (cuadrante) =>
    [1, 2, 3, 4, 5, 6, 7, 8].map((posicion) => cuadrante * 10 + posicion),
);
