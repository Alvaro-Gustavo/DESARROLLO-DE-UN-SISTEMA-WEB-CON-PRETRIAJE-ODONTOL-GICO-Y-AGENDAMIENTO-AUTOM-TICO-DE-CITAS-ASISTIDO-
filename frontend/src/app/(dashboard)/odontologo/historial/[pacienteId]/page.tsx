import type { Metadata } from 'next';

import { LineaDeTiempoClinica } from '@/components/clinico/linea-de-tiempo-clinica';

export const metadata: Metadata = {
  title: 'Historial por consulta | Duodent',
  // Dato de salud: ver la nota equivalente en `odontologo/fichas`.
  robots: { index: false, follow: false },
};

/**
 * Historial clinico de un paciente como linea de tiempo imprimible.
 *
 * Server Component que solo lee el parametro de la ruta y entrega la carcasa:
 * los datos clinicos los pide el cliente con las cookies de la sesion, por la
 * misma razon que en `odontologo/fichas`.
 *
 * El `pacienteId` de la URL NO autoriza nada. Es una pregunta; quien decide que
 * fichas se devuelven —las firmadas por este odontologo, o todas para el
 * auditor— es el backend desde el token.
 */
export default async function PaginaHistorialPorConsulta({
  params,
}: {
  params: Promise<{ pacienteId: string }>;
}) {
  const { pacienteId } = await params;

  return <LineaDeTiempoClinica pacienteId={pacienteId} />;
}
