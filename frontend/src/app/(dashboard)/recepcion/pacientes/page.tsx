import { PanelDelPadron } from '@/components/padron/panel-del-padron';

/**
 * Padron de pacientes (`/recepcion/pacientes`).
 *
 * NO COLISIONA CON EL PROXY, y conviene dejarlo escrito porque el Modulo 6 ya
 * estuvo a punto de romper esta misma regla. El backend atiende el prefijo
 * `/pacientes`, y los rewrites de `next.config.ts` se devuelven como ARRAY, que
 * Next trata como `afterFiles`: se evaluan DESPUES del sistema de archivos. Una
 * pagina en `/pacientes` ganaria, y `GET /pacientes` recibiria el HTML de esta
 * pantalla donde el cliente espera JSON. Colgarla del grupo del rol evita el
 * problema y ademas encaja con el resto de la navegacion.
 */
export default function PaginaPadron() {
  return <PanelDelPadron />;
}
