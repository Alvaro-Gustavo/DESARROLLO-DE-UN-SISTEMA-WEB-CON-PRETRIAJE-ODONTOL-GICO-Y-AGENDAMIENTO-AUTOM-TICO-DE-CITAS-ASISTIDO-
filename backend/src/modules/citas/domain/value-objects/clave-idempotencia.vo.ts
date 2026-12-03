import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

/**
 * Clave que identifica un INTENTO de operacion, no la operacion (RN-07).
 *
 * LA DISTINCION ES TODA LA REGLA. Dos peticiones con la misma clave son el mismo
 * intento visto dos veces —el doble clic, el reintento del navegador tras un
 * timeout, el reenvio de un proxy— y deben producir un unico efecto. Dos
 * peticiones con claves distintas son dos intentos, aunque su cuerpo sea
 * identico: recepcion puede legitimamente cobrar dos veces al mismo paciente por
 * dos citas distintas, y nada en el cuerpo las distinguiria.
 *
 * Por eso la clave la pone el CLIENTE y no el servidor. Un hash del cuerpo
 * parece mas comodo porque no exige nada al cliente, pero confundiria esos dos
 * casos: haria imposible el segundo cobro legitimo y, al mismo tiempo, no
 * protegeria de un reintento cuyo cuerpo cambiara en un campo irrelevante.
 *
 * QUIEN LA GENERA DEBE HACERLA UNICA POR INTENTO. Un UUID v4 por cada pulsacion
 * del boton de confirmar es la forma esperada; el servidor no puede comprobarlo
 * y no lo intenta. Lo que si garantiza es que, una vez vista, esa clave no
 * vuelve a ejecutar nada.
 *
 * El limite de 120 caracteres no es arbitrario: es el ancho de
 * `claves_idempotencia.clave` (VARCHAR(120)). Validarlo aqui convierte un error
 * del motor —22001, cadena demasiado larga, con la transaccion ya abierta— en un
 * 400 que explica que pasa.
 */
export class ClaveIdempotencia {
  /** Ancho de `claves_idempotencia.clave`. */
  static readonly LONGITUD_MAXIMA = 120;

  /**
   * Minimo deliberadamente bajo pero no cero.
   *
   * No pretende medir entropia —el servidor no puede saber si '8' es un UUID mal
   * recortado o una clave legitima de un cliente propio—. Lo que descarta es el
   * caso degenerado: la cadena vacia o de un caracter, que un cliente mal
   * programado enviaria SIEMPRE la misma y convertiria la proteccion en un
   * candado permanente sobre la primera confirmacion que hiciera.
   */
  static readonly LONGITUD_MINIMA = 8;

  /**
   * Caracteres admitidos: lo que cabe en un identificador opaco.
   *
   * Letras, digitos, guion, guion bajo y dos puntos. Deja fuera espacios y
   * puntuacion para que la clave no pueda llevar estructura que alguien
   * intentara interpretar despues —una clave no se parsea, se compara— y para
   * que no haya dos escrituras de la «misma» clave que difieran en un espacio
   * invisible.
   */
  private static readonly PATRON = /^[A-Za-z0-9:_-]+$/u;

  private constructor(readonly valor: string) {}

  static crear(valor: unknown): ClaveIdempotencia {
    if (typeof valor !== 'string') {
      throw new ValorInvalidoError(
        'La clave de idempotencia es obligatoria y debe ser una cadena',
      );
    }

    // Se recorta ANTES de medir: un cliente que anade un salto de linea al
    // copiar la cabecera no debe obtener una clave distinta, porque su intento
    // es el mismo.
    const limpia = valor.trim();

    if (limpia.length < ClaveIdempotencia.LONGITUD_MINIMA) {
      throw new ValorInvalidoError(
        `La clave de idempotencia debe tener al menos ${ClaveIdempotencia.LONGITUD_MINIMA} caracteres`,
      );
    }

    if (limpia.length > ClaveIdempotencia.LONGITUD_MAXIMA) {
      throw new ValorInvalidoError(
        `La clave de idempotencia no puede exceder ${ClaveIdempotencia.LONGITUD_MAXIMA} caracteres`,
      );
    }

    if (!ClaveIdempotencia.PATRON.test(limpia)) {
      throw new ValorInvalidoError(
        'La clave de idempotencia solo admite letras, digitos, guion, guion bajo y dos puntos',
      );
    }

    return new ClaveIdempotencia(limpia);
  }

  equals(otra: ClaveIdempotencia): boolean {
    return this.valor === otra.valor;
  }
}

/**
 * Nombre de la operacion protegida, que forma la clave primaria junto con la
 * clave del cliente: `@@id([operacion, clave])`.
 *
 * POR QUE LA OPERACION ENTRA EN LA CLAVE PRIMARIA. Sin ella, un cliente que
 * reutilizara por error el mismo UUID para confirmar un pago y para, digamos,
 * autorizar un reembolso veria la segunda operacion silenciosamente ignorada,
 * devolviendole el recurso de la primera. Con la operacion dentro, cada una
 * tiene su propio espacio de claves y una colision solo puede ocurrir donde
 * significa algo.
 *
 * El limite es el de la columna: VARCHAR(80).
 */
export const OPERACION_CONFIRMAR_PAGO_RESERVA = 'confirmar-pago-reserva';
