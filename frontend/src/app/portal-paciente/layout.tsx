import { ProveedorDeConsultas } from '@/lib/query/proveedor';

/**
 * Layout del portal del paciente.
 *
 * EXISTE POR UNA SOLA RAZON: dar al portal el proveedor de TanStack Query.
 *
 * Hasta el cierre de la fase 4 el portal no lo necesitaba —pedia sus datos con
 * `useEffect` y `fetch` directos, porque solo leia y solo al montar—. La reserva lo
 * cambia: hay cuatro consultas encadenadas que dependen unas de otras, una mutacion
 * que invalida dos de ellas, y una rejilla que debe envejecer en 30 s porque
 * depende de las citas de otras personas. Eso escrito a mano con `useEffect` es
 * exactamente el codigo que `(dashboard)` dejo de tener cuando adopto Query.
 *
 * NO REUTILIZA EL LAYOUT DE `(dashboard)`, y sigue sin hacerlo: ese trae la barra
 * lateral, el menu por rol y la carcasa del personal de la clinica. El paciente no
 * es personal, y la separacion de ambos arboles es deliberada desde que se creo
 * esta ruta. Lo que se comparte es el proveedor, que es infraestructura, no carcasa.
 *
 * El proveedor monta tambien el `Toaster`, que la reserva necesita para avisar del
 * exito y del 409 de franja ya ocupada.
 */
export default function LayoutPortalPaciente({
  children,
}: LayoutProps<'/portal-paciente'>) {
  return <ProveedorDeConsultas>{children}</ProveedorDeConsultas>;
}
