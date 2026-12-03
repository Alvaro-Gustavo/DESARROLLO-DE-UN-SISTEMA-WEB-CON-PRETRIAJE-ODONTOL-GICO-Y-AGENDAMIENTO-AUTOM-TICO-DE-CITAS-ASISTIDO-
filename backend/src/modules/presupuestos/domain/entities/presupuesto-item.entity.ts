import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import { Dinero } from '../../../../shared/domain/value-objects/dinero.vo';

export interface PresupuestoItemProps {
  readonly id: string;
  readonly presupuestoId: string;
  readonly tipoTratamientoId: string;
  readonly cantidad: number;
  /**
   * Precio unitario CONGELADO en el momento de emitir.
   *
   * No se lee de `tipos_tratamiento.precio_base` al consultar, y esa es la
   * decision de negocio del archivo: subir la tarifa manana no puede alterar lo
   * que ya se le ofrecio a un paciente. Un presupuesto es un compromiso de
   * precio, y leerlo en vivo lo convertiria en una estimacion cambiante.
   *
   * Nada en el esquema obliga a que este valor guarde relacion con el precio
   * base vigente; lo fija la aplicacion al crear el item.
   */
  readonly precioUnitario: Dinero;
}

export interface DatosNuevoItem {
  readonly tipoTratamientoId: string;
  readonly cantidad: number;
  readonly precioUnitario: Dinero;
}

/**
 * Una linea del presupuesto: un tratamiento, una cantidad y un precio.
 *
 * TypeScript puro: sin decoradores de Nest, sin tipos de Prisma, sin HTTP.
 */
export class PresupuestoItem {
  private static readonly PATRON_UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

  /**
   * Refleja `cantidad SMALLINT` con `CHECK (cantidad > 0)`.
   *
   * El techo no es un capricho: un SMALLINT desborda en 32767, y un desbordamiento
   * en una linea de presupuesto se manifestaria como un importe absurdo, no como
   * un error.
   */
  static readonly CANTIDAD_MINIMA = 1;
  static readonly CANTIDAD_MAXIMA = 32767;

  readonly id: string;
  readonly presupuestoId: string;
  readonly tipoTratamientoId: string;
  readonly cantidad: number;
  readonly precioUnitario: Dinero;

  private constructor(props: PresupuestoItemProps) {
    this.id = props.id;
    this.presupuestoId = props.presupuestoId;
    this.tipoTratamientoId = props.tipoTratamientoId;
    this.cantidad = props.cantidad;
    this.precioUnitario = props.precioUnitario;
  }

  static crear(props: PresupuestoItemProps): PresupuestoItem {
    if (!PresupuestoItem.PATRON_UUID.test(props.tipoTratamientoId)) {
      throw new ValorInvalidoError('El tipo de tratamiento no es un UUID valido');
    }

    PresupuestoItem.exigirCantidadValida(props.cantidad);

    return new PresupuestoItem(props);
  }

  /** Mapea una fila existente. NO valida. Solo la usa el adaptador. */
  static reconstituir(props: PresupuestoItemProps): PresupuestoItem {
    return new PresupuestoItem(props);
  }

  /**
   * Valida la cantidad sin necesitar el item construido.
   *
   * Existe por la misma razon que FichaClinica.exigirContenido: `id` y
   * `presupuestoId` los conoce el sistema despues de escribir, asi que la regla
   * tiene que poder comprobarse antes, sobre los datos sueltos. El caso de uso
   * la invoca; `crear` tambien, para que ambas vias apliquen lo mismo.
   */
  static exigirCantidadValida(cantidad: number): void {
    if (!Number.isInteger(cantidad)) {
      throw new ValorInvalidoError('La cantidad debe ser un numero entero');
    }
    if (cantidad < PresupuestoItem.CANTIDAD_MINIMA) {
      throw new ValorInvalidoError(
        'La cantidad de un tratamiento debe ser al menos 1',
      );
    }
    if (cantidad > PresupuestoItem.CANTIDAD_MAXIMA) {
      throw new ValorInvalidoError(
        `La cantidad no puede superar ${PresupuestoItem.CANTIDAD_MAXIMA}`,
      );
    }
  }

  /**
   * Precio unitario por cantidad, en aritmetica entera exacta.
   *
   * Nunca se persiste: es un dato derivado, y guardarlo abriria la posibilidad
   * de que discrepara de los dos valores de los que sale.
   */
  subtotal(): Dinero {
    return this.precioUnitario.por(this.cantidad);
  }
}
