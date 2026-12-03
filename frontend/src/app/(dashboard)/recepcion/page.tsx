import { PanelDeRecepcion } from '@/components/panel/panel-de-recepcion';

/**
 * Panel de recepcion (RECEPCIONISTA).
 *
 * Sustituye al menu de enlaces que habia aqui. El panel consulta estado de
 * servidor —agenda del dia, reservas sin cobrar, solicitudes de cambio— asi que
 * vive en un componente de cliente, igual que `PanelDeAdministracion`: la pagina
 * se queda como el punto de entrada de la ruta y no prerenderiza nada, porque
 * todo lo que muestra depende de la cookie de sesion del navegador.
 */
export default function PaginaRecepcion() {
  return <PanelDeRecepcion />;
}
