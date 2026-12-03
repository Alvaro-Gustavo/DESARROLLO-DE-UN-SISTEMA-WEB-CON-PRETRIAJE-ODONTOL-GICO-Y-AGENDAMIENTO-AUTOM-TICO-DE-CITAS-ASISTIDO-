import { PanelDeRecepcionistas } from '@/components/personal/panel-de-recepcionistas';

/**
 * Gestion del personal de recepcion (`/admin/recepcionistas`).
 *
 * CUELGA DE `/admin` Y NO DE `/recepcion` porque las dos operaciones de
 * escritura —`POST` y `DELETE /recepcionistas/:id`— son de SUPERADMIN. Ponerla
 * en el panel de recepcion invitaria a recepcion a administrarse a si misma y
 * produciria el mismo defecto que la verificacion en vivo encontro en la caja:
 * controles que devuelven 403 garantizado.
 *
 * Una recepcionista si puede LISTAR el directorio, asi que la pantalla no le
 * esta vedada: si llega a ella, ve la tabla sin los controles de escritura.
 *
 * No colisiona con el proxy: el backend atiende `/recepcionistas`, esta pagina
 * vive bajo `/admin/`.
 */
export default function PaginaRecepcionistas() {
  return <PanelDeRecepcionistas />;
}
