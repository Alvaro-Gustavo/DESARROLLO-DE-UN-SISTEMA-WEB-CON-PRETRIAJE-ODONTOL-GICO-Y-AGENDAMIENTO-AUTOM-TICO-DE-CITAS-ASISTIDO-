import { ProveedorDeConsultas } from '@/lib/query/proveedor';

/**
 * Layout del portal de inicio.
 *
 * EXISTE POR UNA SOLA RAZON: dar a la portada el proveedor de TanStack Query.
 *
 * Hasta el gestor de contenidos esta pagina no lo necesitaba —su contenido era
 * estatico, escrito en `lib/contenido/clinica.ts`—. La vitrina lo cambia: los
 * servicios salen de `GET /servicios-portal`, y con `useEffect` y `fetch` a mano
 * habria que escribir el cacheado, la invalidacion y el reintento que Query ya
 * resuelve. Es el mismo motivo por el que el portal del paciente gano el suyo.
 *
 * NO REUTILIZA EL LAYOUT DE `(dashboard)` y sigue sin hacerlo: esa carcasa es la
 * del personal de la clinica, y por esta portada pasan todos los roles. Lo que se
 * comparte es el proveedor, que es infraestructura, no carcasa.
 */
export default function LayoutInicio({ children }: LayoutProps<'/inicio'>) {
  return <ProveedorDeConsultas>{children}</ProveedorDeConsultas>;
}
