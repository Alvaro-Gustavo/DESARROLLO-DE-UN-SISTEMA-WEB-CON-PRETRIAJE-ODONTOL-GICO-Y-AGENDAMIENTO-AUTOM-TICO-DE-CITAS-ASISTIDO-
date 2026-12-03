import { Dinero } from '../../../../shared/domain/value-objects/dinero.vo';

export const PRECIO_DE_TRATAMIENTO_PORT = Symbol('PRECIO_DE_TRATAMIENTO_PORT');

/**
 * Cuanto cuesta un tratamiento.
 *
 * UN PUERTO Y NO UN MODULO IMPORTADO, que es la doctrina del proyecto desde
 * `PerfilDoctorPort` y `AgendaOcupadaPort`: lo que se acopla es una pregunta, no
 * un modulo. Citas necesita saber el precio base para calcular el 30% de RN-06;
 * no necesita el catalogo de tratamientos, ni sus casos de uso, ni su
 * controlador. Importar `TiposTratamientoModule` traeria las tres cosas y ataria
 * el arranque de la agenda al de un modulo del que solo quiere un numero.
 *
 * DEVUELVE `Dinero` Y NO UN NUMERO. El precio vive en la base como
 * DECIMAL(10,2); convertirlo a `number` en la frontera lo haria pasar por el
 * flotante de JavaScript antes de que nadie pudiera opinar, que es precisamente
 * lo que `Dinero` existe para evitar. La conversion correcta —cadena decimal del
 * motor a centavos enteros— la hace el adaptador con `desdePersistencia`.
 */
export interface PrecioDeTratamientoPort {
  /**
   * Precio base del tratamiento, o `null` si no existe.
   *
   * `null` en vez de lanzar: quien pregunta decide que significa. Para la
   * confirmacion de pago significa que la cita apunta a un tratamiento borrado,
   * que es un 404; para otro llamante podria no serlo.
   */
  precioBaseDe(tipoTratamientoId: string): Promise<Dinero | null>;
}
