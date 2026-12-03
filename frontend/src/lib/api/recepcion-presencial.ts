import { api } from '@/lib/http/cliente';
import { CABECERA_IDEMPOTENCIA } from './pagos';
import type {
  AgendarCita,
  CitaRespuesta,
  PacienteRespuesta,
  DisponibilidadRespuesta,
} from '@/types/api';
import type { PaginaRespuesta } from '@/types/api';

export const consultarHuecosRecepcion = (
  doctorId: string,
  fecha: string,
  duracionMinutos: number,
  verificado: boolean,
  signal?: AbortSignal,
) =>
  api.get<DisponibilidadRespuesta>(
    `/disponibilidad?${new URLSearchParams({ doctorId, desde: fecha, hasta: fecha, duracionMinutos: String(duracionMinutos), ...(verificado ? { modalidad: 'PRESENCIAL' } : {}) })}`,
    signal,
  );

export async function listarCitasRecepcion(
  filtro: Record<string, string>,
  signal?: AbortSignal,
) {
  const citas: CitaRespuesta[] = [];
  let pagina = 1;
  let totalPaginas = 1;
  do {
    const p = new URLSearchParams({
      ...filtro,
      pagina: String(pagina),
      tamanoPagina: '100',
    });
    const resultado = await api.get<PaginaRespuesta<CitaRespuesta>>(
      `/citas?${p}`,
      signal,
    );
    citas.push(...resultado.items);
    totalPaginas = resultado.totalPaginas;
    pagina++;
    if (!resultado.items.length) break;
  } while (pagina <= totalPaginas);
  return citas;
}

export interface OpcionesPresenciales {
  readonly pago: 'VERIFICADO' | 'PENDIENTE';
  readonly porcentaje: 30 | 100;
  readonly medio: 'EFECTIVO' | 'QR';
  readonly nota?: string;
  readonly nuevoPaciente?: {
    readonly nombreCompleto: string;
    readonly telefonoContacto: string;
    readonly fechaNacimiento: string;
  };
}
export const registrarPresencial = (datos: {
  nombreCompleto: string;
  telefonoContacto: string;
  fechaNacimiento: string;
}) =>
  api.post<PacienteRespuesta>('/pacientes', {
    ...datos,
    registroPresencial: true,
  });
export const agendarPresencial = (
  datos: AgendarCita & { presencial: OpcionesPresenciales },
  clave: string,
) =>
  api.post<CitaRespuesta>('/citas', datos, { [CABECERA_IDEMPOTENCIA]: clave });
export const mantenerPagoPendiente = (id: string, observacion: string) =>
  api.patch<CitaRespuesta>(
    `/citas/${encodeURIComponent(id)}/confirmacion-de-pago`,
    { decision: 'MANTENER_PENDIENTE', observacion },
  );
export const especialidadLegible = (especialidad: string) =>
  especialidad
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace('odontologia', 'odontología')
    .replace('cirugia', 'cirugía')
    .replace('protesis', 'prótesis')
    .replace('estetica', 'estética')
    .replace(/^./, (c) => c.toUpperCase());
