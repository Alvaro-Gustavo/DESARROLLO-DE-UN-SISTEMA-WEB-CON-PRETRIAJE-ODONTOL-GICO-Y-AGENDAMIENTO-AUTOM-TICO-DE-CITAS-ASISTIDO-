/**
 * Paginacion compartida por todos los listados del sistema.
 *
 * Se declara en el dominio, no en presentacion, porque el puerto del
 * repositorio la necesita en su firma y el dominio no puede importar DTOs.
 */

/** Pagina por defecto cuando el cliente no pide una concreta. */
export const TAMANO_PAGINA_POR_DEFECTO = 20;

/**
 * Techo duro del tamano de pagina.
 *
 * No es una preferencia estetica: sin techo, `?tamanoPagina=1000000` obliga al
 * servidor a materializar la tabla entera en memoria y serializarla a JSON. Un
 * solo cliente tumba el proceso sin necesitar credenciales (ASVS V13.2.2). El
 * DTO lo valida y el repositorio vuelve a acotarlo, porque el repositorio
 * tambien se invoca desde casos de uso que no pasan por un DTO.
 */
export const TAMANO_PAGINA_MAXIMO = 100;

/**
 * Resultado paginado.
 *
 * `pagina` es 1-based: es lo que el cliente entiende y lo que se ve en la URL.
 * La traduccion a OFFSET —que si es 0-based— vive en infraestructura, que es la
 * unica capa que conoce SQL.
 */
export interface PaginaDe<T> {
  readonly items: readonly T[];
  /** Total de filas que cumplen el criterio, no las de esta pagina. */
  readonly total: number;
  readonly pagina: number;
  readonly tamanoPagina: number;
}
