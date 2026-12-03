import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

/**
 * Limites de los campos de texto.
 *
 * Son los MISMOS que declara la tabla, y la duplicacion es intencionada: aqui
 * producen un 400 que explica que recortar, y en el motor producen un 22001 con
 * la transaccion ya abierta. La del motor es la que no se puede esquivar; la de
 * aqui es la unica que el usuario entiende.
 */
export const LIMITES = {
  TITULO: 120,
  DESCRIPCION_CORTA: 280,
  /**
   * La larga no tiene limite en la tabla (es TEXT) pero si aqui.
   *
   * No es un limite de almacenamiento, es de LECTURA: el modal hace scroll, pero
   * nadie lee ocho mil palabras sobre una ortodoncia. Un tope genera la pregunta
   * «¿que sobra?» en el momento de escribir, que es cuando se puede responder.
   */
  DESCRIPCION_LARGA: 4000,
  /** `orden` es SMALLINT; este tope deja margen de sobra sobre su maximo. */
  ORDEN: 9999,
} as const;

export interface ServicioPortalProps {
  readonly id: string;
  readonly titulo: string;
  readonly descripcionCorta: string;
  readonly descripcionLarga: string;
  readonly imagenUrl: string | null;
  readonly orden: number;
  readonly activo: boolean;
  readonly creadoEn: Date;
  readonly actualizadoEn: Date;
}

/** Lo que hace falta para publicar un servicio. Sin `id` ni fechas: las pone la base. */
export interface DatosNuevoServicio {
  readonly titulo: string;
  readonly descripcionCorta: string;
  readonly descripcionLarga: string;
  readonly imagenUrl?: string | null;
  readonly orden?: number;
  readonly activo?: boolean;
}

/**
 * Cambios parciales. Todo opcional, y `undefined` significa «no tocar».
 *
 * LA DISTINCION ENTRE `undefined` Y `null` ES LA QUE IMPORTA, y solo aparece en
 * `imagenUrl`: `undefined` deja la imagen como esta, `null` la RETIRA. Sin esa
 * diferencia no habria forma de quitar una foto sin borrar el servicio entero.
 */
export interface CambiosDelServicio {
  readonly titulo?: string;
  readonly descripcionCorta?: string;
  readonly descripcionLarga?: string;
  readonly imagenUrl?: string | null;
  readonly orden?: number;
  readonly activo?: boolean;
}

/**
 * Entidad de dominio ServicioPortal.
 *
 * TypeScript puro: sin decoradores de Nest, sin tipos de Prisma, sin HTTP.
 *
 * ES LA ENTIDAD MAS SIMPLE DEL SISTEMA, y conviene decir por que: no tiene
 * maquina de estados, ni invariantes entre filas, ni relaciones. Un servicio del
 * portal es texto e imagen. Toda la complejidad de este modulo esta en OTRO
 * sitio —en verificar que una imagen es una imagen— y pretender repartirla aqui
 * para que la entidad «parezca» importante habria sido inventar ceremonia.
 *
 * Lo que si hace, y es su razon de existir: validar los textos antes de que
 * lleguen al motor, y decidir que significa un cambio parcial.
 */
export class ServicioPortal {
  private static readonly PATRON_UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

  readonly id: string;
  readonly titulo: string;
  readonly descripcionCorta: string;
  readonly descripcionLarga: string;
  readonly imagenUrl: string | null;
  readonly orden: number;
  readonly activo: boolean;
  readonly creadoEn: Date;
  readonly actualizadoEn: Date;

  private constructor(props: ServicioPortalProps) {
    this.id = props.id;
    this.titulo = props.titulo;
    this.descripcionCorta = props.descripcionCorta;
    this.descripcionLarga = props.descripcionLarga;
    this.imagenUrl = props.imagenUrl;
    this.orden = props.orden;
    this.activo = props.activo;
    this.creadoEn = props.creadoEn;
    this.actualizadoEn = props.actualizadoEn;
  }

  static crear(props: ServicioPortalProps): ServicioPortal {
    if (!ServicioPortal.PATRON_UUID.test(props.id)) {
      throw new ValorInvalidoError('El identificador del servicio no es un UUID valido');
    }

    ServicioPortal.exigirTextos({
      titulo: props.titulo,
      descripcionCorta: props.descripcionCorta,
      descripcionLarga: props.descripcionLarga,
    });
    ServicioPortal.exigirOrden(props.orden);

    return new ServicioPortal(props);
  }

  /** Mapea una fila existente. NO valida. Solo la usa el adaptador. */
  static reconstituir(props: ServicioPortalProps): ServicioPortal {
    return new ServicioPortal(props);
  }

  /**
   * Valida los textos de un alta o una modificacion.
   *
   * METODO ESTATICO Y NO DE INSTANCIA, a diferencia de lo habitual. La razon es
   * la misma que en `TransaccionFinanciera.exigirCoherencia`: cuando existiria
   * una instancia que validar, la fila ya estaria escrita. `id`, `creadoEn` y
   * `actualizadoEn` los pone el motor, asi que las reglas tienen que aplicarse
   * sobre los datos SUELTOS, antes del INSERT.
   *
   * SE RECORTA ANTES DE MEDIR. Un titulo de 121 caracteres con un espacio al
   * final cabe en la columna una vez recortado, y rechazarlo seria pedantear
   * sobre algo que el usuario no ve.
   */
  static exigirTextos(textos: {
    readonly titulo?: string;
    readonly descripcionCorta?: string;
    readonly descripcionLarga?: string;
  }): void {
    const campos: ReadonlyArray<[string, string | undefined, number]> = [
      ['titulo', textos.titulo, LIMITES.TITULO],
      ['descripcion corta', textos.descripcionCorta, LIMITES.DESCRIPCION_CORTA],
      ['descripcion larga', textos.descripcionLarga, LIMITES.DESCRIPCION_LARGA],
    ];

    for (const [nombre, valor, maximo] of campos) {
      // `undefined` es «no se envia este campo», que en una modificacion parcial
      // es legitimo. Solo se valida lo que llega.
      if (valor === undefined) {
        continue;
      }

      const limpio = valor.trim();

      if (limpio.length === 0) {
        throw new ValorInvalidoError(`El campo ${nombre} no puede estar vacio`);
      }

      if (limpio.length > maximo) {
        throw new ValorInvalidoError(
          `El campo ${nombre} no puede exceder ${maximo} caracteres`,
        );
      }
    }
  }

  static exigirOrden(orden: number | undefined): void {
    if (orden === undefined) {
      return;
    }

    if (!Number.isInteger(orden) || orden < 0 || orden > LIMITES.ORDEN) {
      throw new ValorInvalidoError(
        `El orden debe ser un entero entre 0 y ${LIMITES.ORDEN}`,
      );
    }
  }

  /** ¿Lo ve un visitante del portal? */
  esVisible(): boolean {
    return this.activo;
  }

  /** ¿Tiene imagen que mostrar en la tarjeta? */
  tieneImagen(): boolean {
    return this.imagenUrl !== null && this.imagenUrl.length > 0;
  }
}
