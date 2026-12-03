import { PaginaDe } from '../../../../shared/domain/pagina';
import {
  DatosNuevoTipoTratamiento,
  TipoTratamiento,
} from '../entities/tipo-tratamiento.entity';

/**
 * Puerto de persistencia del catalogo. El dominio declara QUE necesita;
 * infraestructura decide COMO.
 *
 * El token de inyeccion es un Symbol de JavaScript, no un decorador de Nest: asi
 * el dominio sigue sin importar el framework.
 */
export const TIPO_TRATAMIENTO_REPOSITORY = Symbol('TIPO_TRATAMIENTO_REPOSITORY');

/**
 * Criterios del listado del catalogo.
 *
 * `doctorId` ES OPCIONAL, y conviene justificarlo porque el modulo entero gira
 * alrededor del aislamiento entre catalogos. Filtrar es una cosa y autorizar es
 * otra: recepcion necesita ver el catalogo COMPLETO de la clinica para agendar
 * con cualquiera de los tres odontologos, y un doctor necesita ver el suyo
 * acotado. Lo que el aislamiento prohibe es ESCRIBIR en el catalogo ajeno, no
 * leerlo — un precio ofertado no es un dato clinico.
 *
 * `activo` tambien es opcional y tiene tres estados, no dos: `true` (solo lo
 * ofertable), `false` (solo lo retirado) y `undefined` (todo). Sin el tercero no
 * habria forma de que un doctor encontrara un tratamiento que dio de baja para
 * reactivarlo, y acabaria creando un duplicado con otro nombre.
 */
export interface CriteriosListadoTiposTratamiento {
  readonly doctorId?: string;
  readonly activo?: boolean;
  /** 1-based. La traduccion a OFFSET vive en infraestructura. */
  readonly pagina: number;
  readonly tamanoPagina: number;
}

export interface TipoTratamientoRepositoryPort {
  /**
   * Da de alta un tratamiento en el catalogo del doctor indicado.
   *
   * Lanza NombreDeTratamientoDuplicadoError si ese doctor ya tiene uno con ese
   * nombre (23505 / P2002 sobre `@@unique([doctorId, nombre])`), y
   * DoctorDelCatalogoNoEncontradoError si el doctor no existe (23503 / P2003).
   *
   * LA UNICIDAD SE DELEGA AL MOTOR Y NO SE COMPRUEBA ANTES CON UN SELECT. Una
   * consulta previa dejaria una ventana entre la comprobacion y el INSERT en la
   * que otra peticion escribe el mismo nombre (TOCTOU), y el resultado seria un
   * 500 por una restriccion que creiamos haber verificado. La restriccion UNIQUE
   * es atomica por definicion; el trabajo del adaptador es traducir su error, no
   * adelantarse a el.
   */
  crear(datos: DatosNuevoTipoTratamiento): Promise<TipoTratamiento>;

  buscarPorId(id: string): Promise<TipoTratamiento | null>;

  listar(
    criterios: CriteriosListadoTiposTratamiento,
  ): Promise<PaginaDe<TipoTratamiento>>;

  /**
   * Persiste nombre, precio, duracion y el flag `activo`.
   *
   * NUNCA `doctorId` ni `id`, aunque la entidad los lleve. Volcar el dueño
   * permitiria mover una linea del catalogo —con sus citas y presupuestos
   * colgando— de un odontologo a otro con un PATCH. La entidad ya lo impide al
   * no aceptarlo en `actualizar`; el adaptador lo vuelve a impedir porque es la
   * ultima frontera antes del SQL.
   *
   * Lanza TipoTratamientoNoEncontradoError si la fila ya no existe (P2025) y
   * NombreDeTratamientoDuplicadoError si el nombre nuevo choca con otro del
   * mismo doctor.
   */
  actualizar(tipo: TipoTratamiento): Promise<TipoTratamiento>;

  /**
   * Fija (o retira, con `null`) la portada. SOLO esa columna.
   *
   * Separado de `actualizar` a proposito: `actualizar` escribe los cuatro campos
   * editables con lo que la entidad tenia al cargarse, y si tambien escribiera la
   * imagen, una edicion de precio que empezo antes de una subida la borraria al
   * guardar. Cada escritura toca solo lo suyo.
   *
   * Lanza TipoTratamientoNoEncontradoError si la fila ya no existe.
   */
  actualizarImagen(
    id: string,
    imagenUrl: string | null,
  ): Promise<TipoTratamiento>;
}

/*
 * AUSENCIA DE `eliminar`, deliberada y estructural.
 *
 * No es un olvido ni una funcionalidad pendiente: el catalogo NO admite borrado,
 * y por eso el puerto ni siquiera nombra la operacion. Un metodo que el dominio
 * no declara es un metodo que nadie puede llamar por descuido.
 *
 * El motor ya lo impediria —`citas.tipo_tratamiento_id` y
 * `presupuesto_items.tipo_tratamiento_id` son ON DELETE RESTRICT— pero apoyarse
 * solo en eso dejaria un hueco real: un tratamiento recien creado, todavia sin
 * citas ni presupuestos, SI se podria borrar. Es decir, el borrado funcionaria a
 * veces, que es la peor garantia posible. Con `activo` la regla es una sola y
 * siempre la misma: los tratamientos se retiran, no se borran.
 *
 * Lo que queda anotado como pendiente real: no hay purga administrativa para un
 * tratamiento creado por error y jamas usado. Hoy se queda inactivo para
 * siempre. Cerrarlo exige decidir quien puede purgar y bajo que condiciones
 * —"sin citas NI presupuestos que lo referencien"—, y eso merece decidirse
 * aparte y no colarse aqui como un `eliminar()` de conveniencia.
 */
