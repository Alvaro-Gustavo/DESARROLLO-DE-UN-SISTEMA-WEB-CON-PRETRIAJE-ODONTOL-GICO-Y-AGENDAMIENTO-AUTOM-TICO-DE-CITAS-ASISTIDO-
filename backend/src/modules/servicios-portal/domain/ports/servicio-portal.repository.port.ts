import {
  CambiosDelServicio,
  DatosNuevoServicio,
  ServicioPortal,
} from '../entities/servicio-portal.entity';

export const SERVICIO_PORTAL_REPOSITORY = Symbol('SERVICIO_PORTAL_REPOSITORY');

/**
 * Puerto de persistencia del contenido del portal.
 *
 * SIN PAGINACION, Y ES LA UNICA EXCEPCION DEL SISTEMA. Todos los demas listados
 * la llevan obligatoria —la agenda, el padron, el ledger crecen sin techo— y aqui
 * no, por una razon de dominio: esto es una VITRINA. Son las especialidades que
 * una clinica dental ofrece, del orden de diez, y el portal las pinta todas en
 * una rejilla. Paginar la vitrina obligaria al visitante a pulsar «siguiente»
 * para ver si hay endodoncia.
 *
 * Lo que acota el riesgo no es el `LIMIT`, es que solo recepcion puede crear
 * filas: no hay forma de que un usuario llene esta tabla. Si algun dia llegara a
 * cientos, el problema seria de producto —una vitrina con cien tarjetas no la
 * lee nadie— antes que de rendimiento.
 */
export interface CriteriosDeVitrina {
  /**
   * `true` devuelve solo lo publicado; `undefined` devuelve todo.
   *
   * El portal publico pide `true`; el panel de recepcion lo omite, porque
   * necesita ver lo despublicado para volver a publicarlo. Es la misma forma del
   * filtro `activo` del catalogo de tratamientos, y por el mismo motivo.
   */
  readonly soloActivos?: boolean;
}

export interface ServicioPortalRepositoryPort {
  /**
   * La vitrina, ORDENADA por el puerto y no por el cliente.
   *
   * El orden lo fija `orden ASC, titulo ASC` y no se puede cambiar desde la
   * peticion. Es deliberado: el orden ES el contenido —recepcion decide que
   * especialidad va primero— y dejar que el cliente lo invirtiera convertiria una
   * decision editorial en un parametro de URL.
   *
   * `titulo` desempata porque `orden` NO es unico: ver la nota del modelo sobre
   * por que forzar unicidad convertiria reordenar dos tarjetas en una
   * transaccion con valores temporales.
   */
  listar(criterios: CriteriosDeVitrina): Promise<readonly ServicioPortal[]>;

  buscarPorId(id: string): Promise<ServicioPortal | null>;

  crear(datos: DatosNuevoServicio): Promise<ServicioPortal>;

  /**
   * Aplica cambios PARCIALES.
   *
   * Solo escribe las claves presentes en `cambios`, y esa precision importa: si
   * volcara la entidad entera, dos recepcionistas editando servicios distintos a
   * la vez harian que la segunda en guardar revirtiera el texto de la primera
   * con el valor que leyo al abrir la pantalla.
   *
   * Lanza ServicioPortalNoEncontradoError si la fila ya no existe.
   */
  actualizar(id: string, cambios: CambiosDelServicio): Promise<ServicioPortal>;

  /**
   * BORRADO REAL, y es la unica tabla del sistema que lo admite.
   *
   * En el resto —citas, transacciones, fichas— borrar destruiria trazabilidad, y
   * la baja es un cambio de estado. Aqui no: un servicio del portal no es
   * referenciado por nada (no tiene una sola clave foranea entrante) y no
   * documenta ningun hecho ocurrido. Es texto publicitario.
   *
   * Aun asi el panel ofrece ANTES `activo = false`, porque despublicar conserva
   * el texto para volver a usarlo. El borrado es para lo que se creo por error.
   *
   * Devuelve la ruta de la imagen que colgaba del servicio, o `null`. El llamante
   * la necesita para borrar el archivo: la fila se va, y sin esto el archivo
   * quedaria huerfano en el disco para siempre.
   */
  eliminar(id: string): Promise<string | null>;
}
