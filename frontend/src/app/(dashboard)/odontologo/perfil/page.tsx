import type { Metadata } from 'next';

import { EditorDePerfilPublico } from '@/components/perfil/editor-de-perfil-publico';

export const metadata: Metadata = {
  title: 'Mi perfil publico | Duodent',
};

/**
 * CMS del perfil publico del odontologo. Server Component que solo entrega la
 * carcasa: el perfil se lee y se guarda desde el cliente con la sesion, y el
 * backend lo resuelve desde el token (`/doctores/mi-perfil`).
 */
export default function PaginaMiPerfilPublico() {
  return <EditorDePerfilPublico />;
}
