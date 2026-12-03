export const ALMACEN_DE_IMAGENES = Symbol('ALMACEN_DE_IMAGENES');

/**
 * Donde viven las imagenes del portal.
 *
 * UN PUERTO Y NO `fs` DIRECTO en el caso de uso, aunque hoy la implementacion sea
 * el disco local. No es anticipacion gratuita: es lo que permite que las pruebas
 * del caso de uso no escriban en el sistema de archivos, y lo que hara que mover
 * esto a S3 o a un volumen compartido sea un adaptador nuevo en vez de una
 * reescritura. El dominio solo necesita saber «guarda estos bytes y dime con que
 * ruta publica se sirven».
 *
 * LA DECISION DE ALMACENAMIENTO, declarada aqui porque es donde se lee:
 *
 * SE GUARDA EN DISCO LOCAL Y EN LA BASE SOLO LA RUTA. La alternativa —un BYTEA
 * en PostgreSQL— se descarto por tres razones concretas:
 *
 *   1. Cada visita al portal publico pasaria por Node y por el motor para pintar
 *      una imagen que no cambia nunca. Servida como archivo estatico, la sirve
 *      Express sin tocar la base, y un proxy delante podria cachearla.
 *   2. Las copias de seguridad de la base se multiplicarian por el peso de las
 *      fotos. `pg_dump` de esta base pesa 124 KB; diez imagenes de 2 MB la
 *      llevarian a 20 MB, y ese volcado es el que se restaura para pruebas.
 *   3. `transacciones_financieras` y `fichas_clinicas` son append-only por
 *      trigger. Mezclar binarios grandes con tablas que nunca se purgan haria
 *      crecer el volumen de la base sin via de limpieza.
 *
 * EL PRECIO, declarado: los archivos NO estan en el volcado de la base. Un
 * respaldo completo son dos cosas —`pg_dump` mas la carpeta `uploads/`— y
 * restaurar solo la base deja las rutas apuntando a archivos que no existen. El
 * portal lo tolera (la tarjeta se pinta sin foto) pero hay que saberlo.
 */
export interface AlmacenDeImagenesPort {
  /**
   * Escribe los bytes y devuelve la RUTA PUBLICA con la que se serviran.
   *
   * Devuelve la ruta y no el nombre: el caso de uso guarda en la base lo que el
   * navegador va a pedir, y quien decide ese prefijo es quien sirve los archivos
   * —este adaptador—, no el dominio. Si manana se sirviera desde un CDN, el
   * cambio seria aqui dentro.
   *
   * Lanza AlmacenDeImagenesNoDisponibleError si no se puede escribir.
   */
  guardar(nombreDeArchivo: string, bytes: Uint8Array): Promise<string>;

  /**
   * Borra el archivo de una ruta publica. NO lanza si ya no existe.
   *
   * ES IDEMPOTENTE A PROPOSITO. Se invoca al reemplazar una imagen y al eliminar
   * un servicio, y en los dos casos lo que importa es el estado final: que el
   * archivo no este. Que falte ya no es un problema que haya que reportar — y
   * lanzar ahi haria fallar el borrado de un servicio por culpa de un archivo que
   * alguien limpio a mano.
   */
  borrar(rutaPublica: string | null): Promise<void>;
}
