import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

export interface RecepcionistaProps {
  readonly id: string;
  readonly usuarioId: string;
  readonly creadoEn: Date;
}

/**
 * Datos para dar de alta a un recepcionista.
 *
 * Solo `usuarioId`: el id lo genera PostgreSQL con gen_random_uuid() y la marca
 * de tiempo su DEFAULT now(). Por eso el repositorio devuelve la entidad ya
 * identificada en lugar de recibirla completa, igual que en Pacientes y
 * Doctores.
 */
export interface DatosNuevoRecepcionista {
  readonly usuarioId: string;
}

/**
 * Entidad de dominio Recepcionista.
 *
 * TypeScript puro: sin decoradores de Nest, sin tipos de Prisma, sin HTTP.
 *
 * AUSENCIA DELIBERADA DE VALUE OBJECTS, verificada contra prisma/schema.prisma.
 * El modelo tiene exactamente tres columnas —`id`, `usuario_id` y `creado_en`—
 * y ninguna es un dato de negocio: dos las genera la base y la tercera es una
 * clave foranea. No hay nada que encapsular. Crear un VO aqui por simetria con
 * NombreCompleto o NumeroColegiatura seria ceremonia sobre nada, y aumentaria
 * la superficie de codigo sin proteger ninguna invariante.
 *
 * QUE ES ESTA ENTIDAD, Y QUE NO ES. No es "el rol de recepcionista": ese vive
 * en `usuarios.rol` y es lo que consulta RolesGuard. Esta fila es el PERFIL,
 * el registro de que una cuenta concreta ejerce como recepcion desde una fecha
 * concreta. La distincion importa: alguien puede tener rol RECEPCIONISTA sin
 * perfil —recien creado y aun no dado de alta— y el sistema debe distinguir
 * ambos estados en vez de deducir uno del otro.
 *
 * Inmutable, como sus hermanas. En este caso la inmutabilidad es casi trivial,
 * porque no existe ninguna operacion de modificacion: los tres campos son
 * identidad o los asigna el motor. Se mantiene el patron igualmente para que la
 * entidad no sea la excepcion que haya que recordar.
 */
export class Recepcionista {
  /**
   * Forma de un UUID v4, que es lo que genera gen_random_uuid(). Se comprueba
   * en el dominio porque un `usuarioId` con basura no falla al construir el
   * objeto: falla mucho despues, como violacion de FK, con un error opaco del
   * motor y una transaccion ya abierta.
   */
  private static readonly PATRON_UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

  readonly id: string;
  readonly usuarioId: string;
  readonly creadoEn: Date;

  private constructor(props: RecepcionistaProps) {
    this.id = props.id;
    this.usuarioId = props.usuarioId;
    this.creadoEn = props.creadoEn;
  }

  /**
   * Unica via para construir un Recepcionista validado.
   *
   * Sin value objects que garanticen nada, TODAS las invariantes del agregado
   * viven aqui. Son pocas porque el modelo es pequeno, no porque se hayan
   * omitido.
   */
  static crear(props: RecepcionistaProps): Recepcionista {
    if (!Recepcionista.PATRON_UUID.test(props.id)) {
      throw new ValorInvalidoError(
        'El identificador del recepcionista no es un UUID valido',
      );
    }
    if (!Recepcionista.PATRON_UUID.test(props.usuarioId)) {
      // Un recepcionista sin cuenta no puede existir: la columna es NOT NULL y
      // UNIQUE.
      throw new ValorInvalidoError(
        'El recepcionista debe estar vinculado a una cuenta de usuario valida',
      );
    }
    if (Number.isNaN(props.creadoEn.getTime())) {
      throw new ValorInvalidoError(
        'La fecha de creacion del recepcionista no es valida',
      );
    }

    return new Recepcionista(props);
  }

  /**
   * Mapea una fila existente. NO valida.
   *
   * Mismo criterio que en Doctor: una fila escrita por una carga historica, o
   * bajo una version anterior de las reglas, tiene que poder LEERSE. Si la
   * lectura validara, endurecer manana una regla volveria ilegibles a los
   * registros ya existentes, imposibles incluso de corregir. La validacion es
   * responsabilidad de la escritura.
   *
   * La usa exclusivamente el adaptador de persistencia.
   */
  static reconstituir(props: RecepcionistaProps): Recepcionista {
    return new Recepcionista(props);
  }

  /**
   * ¿Es el perfil de esta cuenta?
   *
   * Lo consulta la autorizacion por recurso: un guard sabe si un RECEPCIONISTA
   * puede entrar al endpoint, pero no si el perfil que pide es el suyo
   * (ASVS V4.1.3).
   */
  perteneceA(usuarioId: string): boolean {
    return this.usuarioId === usuarioId;
  }
}
