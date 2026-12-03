'use client';
import type { CitaRespuesta } from '@/types/api';
import { EstadoRecepcion } from './cita-recepcion-card';
import { formatearFechaYHora } from '@/lib/fecha';

export function PendientesAtencion({
  citas,
  cargando,
  error,
  onAbrir,
  onReintentar,
}: {
  readonly citas: readonly CitaRespuesta[];
  readonly cargando: boolean;
  readonly error: boolean;
  readonly onAbrir: (id: string, accion: 'detalle' | 'validar') => void;
  readonly onReintentar: () => void;
}) {
  const ordenadas = [...citas].sort(
    (a, b) =>
      Number(!!b.recepcion?.pagoReportado) -
        Number(!!a.recepcion?.pagoReportado) ||
      (a.reservaExpiraEn ?? '').localeCompare(b.reservaExpiraEn ?? ''),
  );
  return (
    <aside
      aria-label="Pendientes de atención"
      className="self-start rounded-2xl border border-amber-200 bg-white p-4 shadow-sm lg:sticky lg:top-24"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold text-slate-900">Pendientes de atención</h2>
        <span className="rounded-full bg-amber-100 px-2.5 py-1 text-sm font-bold text-amber-900">
          {citas.length}
        </span>
      </div>
      <p className="mt-2 text-sm text-slate-600">
        Reservas de todas las fechas. Primero, pagos reportados.
      </p>
      {cargando ? (
        <p role="status" className="mt-5 text-sm">
          Cargando pendientes…
        </p>
      ) : error ? (
        <div role="alert" className="mt-4 text-sm text-red-800">
          No se pudieron cargar los pendientes.
          <button
            type="button"
            onClick={onReintentar}
            className="ml-2 underline"
          >
            Reintentar
          </button>
        </div>
      ) : !ordenadas.length ? (
        <p className="mt-5 rounded-xl bg-emerald-50 p-4 text-sm text-[#065f46]">
          No hay reservas pendientes.
        </p>
      ) : (
        <ul className="mt-4 max-h-[65dvh] space-y-3 overflow-y-auto pr-1">
          {ordenadas.map((cita) => (
            <li key={cita.id}>
              <button
                type="button"
                onClick={() =>
                  onAbrir(
                    cita.id,
                    cita.recepcion?.pagoReportado ? 'validar' : 'detalle',
                  )
                }
                className="w-full rounded-xl border border-slate-200 p-3 text-left transition-colors hover:border-emerald-300 hover:bg-emerald-50 focus-visible:outline-2 focus-visible:outline-emerald-700"
              >
                <EstadoRecepcion cita={cita} />
                <span className="mt-2 block font-medium text-slate-900">
                  {cita.recepcion?.nombrePaciente ?? 'Paciente'}
                </span>
                <span className="mt-1 block text-sm text-slate-600">
                  {cita.recepcion?.tratamiento} ·{' '}
                  {formatearFechaYHora(cita.fechaHoraInicio)}
                </span>
                <span className="mt-2 block text-sm font-semibold text-[#047857]">
                  {cita.recepcion?.pagoReportado
                    ? 'Validar pago'
                    : 'Ver reserva'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
