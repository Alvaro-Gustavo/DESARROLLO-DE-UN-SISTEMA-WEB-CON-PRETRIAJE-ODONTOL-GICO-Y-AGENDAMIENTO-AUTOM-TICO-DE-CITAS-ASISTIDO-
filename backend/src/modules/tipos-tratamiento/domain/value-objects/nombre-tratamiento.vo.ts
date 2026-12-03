import { NombreDeTratamientoInvalidoError } from '../errors/tipos-tratamiento.errors';

/**
 * Nombre de un tratamiento dentro del catalogo de UN doctor.
 *
 * NO ES UN `string` SUELTO PORQUE ES LA MITAD DE UNA CLAVE UNICA. La tabla lleva
 * `@@unique([doctorId, nombre])`, asi que este texto no es una etiqueta
 * decorativa: es lo que decide si dos filas son el mismo tratamiento o dos
 * distintos. Y una restriccion UNIQUE compara bytes, no intenciones.
 *
 * DE AHI LA NORMALIZACION, que es la unica responsabilidad interesante del VO.
 * Sin ella, "Endodoncia", "Endodoncia " y "Endodoncia  unirradicular" (con dos
 * espacios) son tres filas legitimas para PostgreSQL y tres entradas
 * indistinguibles para el odontologo que mira su catalogo. El caso real no es
 * malicioso: es un copiar-pegar desde una hoja de calculo con un espacio final.
 *
 * Se aplican dos reglas y solo dos:
 *
 *   1. Recorte de los extremos.
 *   2. Colapso de cualquier secuencia de espacios interna a UN espacio.
 *
 * LO QUE NO SE HACE, y conviene que conste: NO se normaliza el uso de mayusculas.
 * "endodoncia" y "Endodoncia" siguen siendo dos filas distintas para el motor,
 * porque la columna es `VARCHAR(150)` y no `CITEXT` —a diferencia de
 * `usuarios.email`, que si lo es—. Cerrar ese hueco exige una migracion que
 * cambie el tipo de la columna, no un `toLowerCase()` aqui: bajar el nombre a
 * minusculas en el dominio destruiria la capitalizacion que el doctor escribio
 * y que el paciente ve en su presupuesto, y comprobarlo con una consulta previa
 * insensible a mayusculas dejaria una ventana TOCTOU entre la consulta y el
 * INSERT. Queda anotado como limitacion conocida, no como descuido.
 */
export class NombreTratamiento {
  /**
   * Techo heredado de la columna: `VARCHAR(150)`.
   *
   * Se valida en el dominio para que un nombre desmedido falle con un mensaje
   * util en vez de como un error opaco de truncamiento del motor.
   */
  static readonly LONGITUD_MAXIMA = 150;

  /**
   * Suelo propio del negocio, no de la columna.
   *
   * Un nombre de un solo caracter no identifica un tratamiento ante un paciente
   * que lee su presupuesto. Tres es el minimo que admite una abreviatura real
   * ("RX", no; "TAC", si).
   */
  static readonly LONGITUD_MINIMA = 3;

  private constructor(readonly valor: string) {}

  static crear(valor: string): NombreTratamiento {
    if (typeof valor !== 'string') {
      throw new NombreDeTratamientoInvalidoError(
        'El nombre del tratamiento debe ser una cadena de texto',
      );
    }

    const normalizado = NombreTratamiento.normalizar(valor);

    if (normalizado.length < NombreTratamiento.LONGITUD_MINIMA) {
      throw new NombreDeTratamientoInvalidoError(
        `El nombre del tratamiento debe tener al menos ${NombreTratamiento.LONGITUD_MINIMA} caracteres`,
      );
    }

    if (normalizado.length > NombreTratamiento.LONGITUD_MAXIMA) {
      throw new NombreDeTratamientoInvalidoError(
        `El nombre del tratamiento no puede superar ${NombreTratamiento.LONGITUD_MAXIMA} caracteres`,
      );
    }

    return new NombreTratamiento(normalizado);
  }

  /**
   * Mapea un valor ya persistido SIN validar.
   *
   * Misma razon que en `Dinero.desdePersistencia` y en el resto de value objects
   * del sistema: si manana se endurecieran las reglas —un maximo mas corto, un
   * minimo mas largo—, las filas escritas bajo las reglas anteriores tienen que
   * seguir siendo legibles. Validar en lectura convertiria un cambio de reglas en
   * un catalogo historico imposible de abrir, y con el en presupuestos y citas
   * que no se pueden mostrar porque su tratamiento ya no carga.
   */
  static desdePersistencia(valor: string): NombreTratamiento {
    return new NombreTratamiento(valor);
  }

  /**
   * Recorta los extremos y colapsa los espacios internos.
   *
   * Se expone como estatica —y no solo como paso interno de `crear`— porque el
   * adaptador de persistencia necesita normalizar IGUAL el nombre que usa para
   * buscar duplicados que el que escribe. Si ambas rutas normalizaran por su
   * cuenta acabarian divergiendo, que es justo el fallo que la clave unica no
   * podria detectar.
   *
   * `\s` cubre tabuladores y saltos de linea ademas del espacio: los tres llegan
   * de un copiar-pegar y los tres producen filas duplicadas invisibles.
   */
  static normalizar(valor: string): string {
    return valor.trim().replace(/\s+/gu, ' ');
  }

  /**
   * Igualdad tal y como la entiende la clave unica de la tabla.
   *
   * Sensible a mayusculas, a proposito: es exactamente lo que compara
   * PostgreSQL sobre una columna `VARCHAR`. Un `equals` mas indulgente que la
   * restriccion real mentiria sobre lo que el motor va a aceptar.
   */
  equals(otro: NombreTratamiento): boolean {
    return this.valor === otro.valor;
  }

  toString(): string {
    return this.valor;
  }
}
