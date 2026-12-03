import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import { Dinero } from '../../../../shared/domain/value-objects/dinero.vo';
import { ActualizacionVaciaError } from '../errors/tipos-tratamiento.errors';
import { DuracionTratamiento } from '../value-objects/duracion-tratamiento.vo';
import { NombreTratamiento } from '../value-objects/nombre-tratamiento.vo';

export interface TipoTratamientoProps {
  readonly id: string;
  /** Dueño del catalogo. Sale del token, nunca del cuerpo. */
  readonly doctorId: string;
  readonly nombre: NombreTratamiento;
  readonly precioBase: Dinero;
  readonly duracion: DuracionTratamiento;
  readonly activo: boolean;
  /**
   * Ruta publica de la portada, o null. OPCIONAL en las props para que crear un
   * tratamiento no exija pensar en la foto: nace sin ella.
   *
   * NO ES UN CAMBIO DE `actualizar`. La portada se sustituye por su propio
   * endpoint multipart y su propio metodo del repositorio, de modo que editar el
   * precio nunca pisa una imagen subida a la vez — ver
   * `GestionarPortadaDeTratamientoUseCase`.
   */
  readonly imagenUrl?: string | null;
  readonly descripcion?: string | null;
}

export interface DatosNuevoTipoTratamiento {
  readonly doctorId: string;
  readonly nombre: NombreTratamiento;
  readonly precioBase: Dinero;
  readonly duracion: DuracionTratamiento;
  readonly descripcion: string | null;
}

/** Campos que una actualizacion puede tocar. Todos opcionales; al menos uno. */
export interface CambiosDeTipoTratamiento {
  readonly nombre?: NombreTratamiento;
  readonly precioBase?: Dinero;
  readonly duracion?: DuracionTratamiento;
  readonly activo?: boolean;
  /** `null` la borra; ausente, no la toca. Ver `normalizarDescripcion`. */
  readonly descripcion?: string | null;
}

/** Tope de la descripcion. Debe coincidir con la columna VARCHAR(1000). */
export const DESCRIPCION_TRATAMIENTO_MAXIMA = 1000;

/**
 * La descripcion que se guarda: recortada, y `null` si queda vacia.
 *
 * El tope se vuelve a aplicar aqui aunque el DTO ya lo valide: la entidad no
 * confia en que todo llamante pase por HTTP.
 */
export const normalizarDescripcion = (
  texto: string | null | undefined,
): string | null => {
  const limpio = texto?.trim() ?? '';

  if (limpio.length > DESCRIPCION_TRATAMIENTO_MAXIMA) {
    throw new ValorInvalidoError(
      `La descripcion no puede superar ${DESCRIPCION_TRATAMIENTO_MAXIMA} caracteres`,
    );
  }

  return limpio.length === 0 ? null : limpio;
};

/**
 * Entidad de dominio TipoTratamiento: una linea del catalogo de UN odontologo.
 *
 * TypeScript puro: sin decoradores de Nest, sin tipos de Prisma, sin HTTP.
 *
 * EL CATALOGO ES POR DOCTOR, NO POR CLINICA, y esa es la regla que da forma al
 * modulo entero. El consultorio tiene tres odontologos independientes que
 * comparten local pero gestionan su propia agenda, tarifas e historial. "Corona
 * de porcelana" puede costar 1.200 con uno y 1.500 con otro, y cada uno responde
 * de lo que ofrece. La tabla lo impone con `@@unique([doctorId, nombre])`: unico
 * POR DOCTOR, no globalmente.
 *
 * NO SE BORRA, SE DESACTIVA. `activo` es un campo real y no un adorno: citas y
 * presupuestos ya emitidos apuntan a esta fila con ON DELETE RESTRICT, asi que
 * un DELETE o falla —dejando al doctor sin forma de retirar un tratamiento— o,
 * si alguien lo forzara aflojando la FK, dejaria presupuestos historicos
 * incapaces de explicar que se ofrecio. La baja logica conserva el pasado y
 * retira el tratamiento de la oferta futura, que es exactamente lo que el
 * negocio pide. Es el mismo criterio que llevo a Presupuestos a no tener DELETE.
 *
 * EL PRECIO DE AQUI ES UN PRECIO BASE, NO EL PRECIO COBRADO. Cuando se emite un
 * presupuesto, la linea copia su propio `precioUnitario`. La copia es
 * intencional: si el presupuesto leyera el precio del catalogo al mostrarse,
 * subir la tarifa manana reescribiria en silencio ofertas ya enviadas a
 * pacientes. El catalogo dice "cuanto cuesta hoy"; el presupuesto dice "cuanto
 * se le ofrecio aquel dia".
 *
 * Inmutable, como sus hermanas: cualquier cambio devuelve una instancia nueva.
 */
export class TipoTratamiento {
  private static readonly PATRON_UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

  readonly id: string;
  readonly doctorId: string;
  readonly nombre: NombreTratamiento;
  readonly precioBase: Dinero;
  readonly duracion: DuracionTratamiento;
  readonly activo: boolean;
  readonly imagenUrl: string | null;
  readonly descripcion: string | null;

  private constructor(props: TipoTratamientoProps) {
    this.id = props.id;
    this.doctorId = props.doctorId;
    this.nombre = props.nombre;
    this.precioBase = props.precioBase;
    this.duracion = props.duracion;
    this.activo = props.activo;
    this.imagenUrl = props.imagenUrl ?? null;
    this.descripcion = props.descripcion ?? null;
  }

  static crear(props: TipoTratamientoProps): TipoTratamiento {
    const identificadores: ReadonlyArray<[string, string]> = [
      ['identificador del tratamiento', props.id],
      ['doctor', props.doctorId],
    ];

    for (const [nombre, valor] of identificadores) {
      if (!TipoTratamiento.PATRON_UUID.test(valor)) {
        throw new ValorInvalidoError(`El ${nombre} no es un UUID valido`);
      }
    }

    return new TipoTratamiento(props);
  }

  /** Mapea una fila existente. NO valida. Solo la usa el adaptador. */
  static reconstituir(props: TipoTratamientoProps): TipoTratamiento {
    return new TipoTratamiento(props);
  }

  /**
   * Aplica los cambios recibidos y devuelve una instancia nueva.
   *
   * `doctorId` NO ES ACTUALIZABLE y su ausencia de `CambiosDeTipoTratamiento` es
   * la salvaguarda principal de la entidad. Permitir moverlo seria permitir
   * transferir una linea del catalogo de un odontologo a otro —con su historial
   * de citas y presupuestos colgando— por un simple PATCH. Un tratamiento de
   * otro doctor no se adopta: se crea uno propio.
   *
   * `id` tampoco, por razones obvias.
   *
   * DEVUELVE `this` SI NADA CAMBIA DE VALOR, no solo si no se envio nada. Poner
   * `activo: false` sobre un tratamiento ya inactivo es idempotente, igual que
   * reenviar el estado actual de una Cita o un Presupuesto: el caso de uso mira
   * la identidad de la instancia para saltarse un UPDATE que no haria nada.
   *
   * Lanza ActualizacionVaciaError si no se indico NINGUN campo. Se distingue del
   * caso anterior a proposito: "no me mandaste nada" es un error del cliente;
   * "me mandaste lo que ya habia" es una operacion valida sin efecto.
   */
  actualizar(cambios: CambiosDeTipoTratamiento): TipoTratamiento {
    const seIndicoAlgo =
      cambios.nombre !== undefined ||
      cambios.precioBase !== undefined ||
      cambios.duracion !== undefined ||
      cambios.activo !== undefined ||
      cambios.descripcion !== undefined;

    if (!seIndicoAlgo) {
      throw new ActualizacionVaciaError();
    }

    const nombre = cambios.nombre ?? this.nombre;
    const precioBase = cambios.precioBase ?? this.precioBase;
    const duracion = cambios.duracion ?? this.duracion;
    const activo = cambios.activo ?? this.activo;
    const descripcion =
      cambios.descripcion === undefined
        ? this.descripcion
        : normalizarDescripcion(cambios.descripcion);

    const sinCambioReal =
      nombre.equals(this.nombre) &&
      precioBase.equals(this.precioBase) &&
      duracion.equals(this.duracion) &&
      activo === this.activo &&
      descripcion === this.descripcion;

    if (sinCambioReal) {
      return this;
    }

    return new TipoTratamiento({
      id: this.id,
      doctorId: this.doctorId,
      nombre,
      precioBase,
      duracion,
      activo,
      imagenUrl: this.imagenUrl,
      descripcion,
    });
  }

  /**
   * Retira el tratamiento de la oferta sin borrar su historia.
   *
   * Azucar sobre `actualizar({ activo: false })`, y merece nombre propio porque
   * es la operacion que SUSTITUYE al borrado. Que se lea `desactivar()` en el
   * caso de uso —y no un `eliminar()` que no existe— es parte de lo que impide
   * que alguien vuelva a plantearse el DELETE.
   */
  desactivar(): TipoTratamiento {
    return this.actualizar({ activo: false });
  }

  /** Vuelve a ponerlo en la oferta. El inverso exacto de `desactivar`. */
  activar(): TipoTratamiento {
    return this.actualizar({ activo: true });
  }

  /**
   * ¿Este tratamiento pertenece al catalogo de ese doctor?
   *
   * Lo consultan los casos de uso de escritura antes de dejar tocar nada. Es la
   * comprobacion que hace real el aislamiento entre los tres odontologos.
   */
  esDelDoctor(doctorId: string): boolean {
    return this.doctorId === doctorId;
  }
}
