'use client';
import { formatearHora } from '@/lib/fecha';
import type { CitaRespuesta } from '@/types/api';

export function EstadoRecepcion({ cita }: { readonly cita: CitaRespuesta }) {
  const reportado =
    cita.estado === 'RESERVADA' && cita.recepcion?.pagoReportado;
  const asegurada = cita.estado === 'AGENDADA' || cita.estado === 'CONFIRMADA';
  const texto = reportado
    ? 'Pago por verificar'
    : asegurada
      ? 'Confirmada / Asegurada'
      : cita.estado === 'RESERVADA'
        ? 'Pendiente de pago'
        : (
            {
              CHECKIN: 'En recepción',
              EN_ATENCION: 'En atención',
              COMPLETADA: 'Atendida',
              CANCELADA: 'Cancelada',
              EXPIRADA: 'Vencida',
              NO_ASISTIO: 'No asistió',
            } as Record<string, string>
          )[cita.estado];
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-1 text-sm font-medium ${reportado ? 'border-amber-300 bg-amber-100 text-amber-950' : asegurada ? 'border-emerald-200 bg-emerald-100 text-[#065f46]' : 'border-slate-200 bg-slate-100 text-slate-700'}`}
    >
      {texto}
    </span>
  );
}

export function CitaRecepcionCard({
  cita,
  resaltada,
  onAbrir,
}: {
  readonly cita: CitaRespuesta;
  readonly resaltada?: boolean;
  readonly onAbrir: (id: string, accion: 'detalle' | 'validar') => void;
}) {
  return (
    <article
      id={`cita-${cita.id}`}
      className={`scroll-mt-24 rounded-xl border bg-white p-4 transition-shadow ${resaltada ? 'border-emerald-600 ring-2 ring-emerald-500/30' : 'border-slate-200'}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="font-semibold tabular-nums text-[#065f46]">
          {formatearHora(cita.fechaHoraInicio)} –{' '}
          {formatearHora(cita.fechaHoraFin)}
        </p>
        <EstadoRecepcion cita={cita} />
      </div>
      <h3 className="mt-2 font-semibold text-slate-900">
        {cita.recepcion?.nombrePaciente ?? 'Cargando paciente…'}
      </h3>
      <p className="mt-1 text-sm text-slate-600">
        {cita.recepcion?.tratamiento ?? 'Tratamiento'} · {cita.duracionMinutos}{' '}
        min
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium hover:bg-slate-50"
          onClick={() => onAbrir(cita.id, 'detalle')}
        >
          Ver detalle
        </button>
        {cita.estado === 'RESERVADA' && (
          <button
            type="button"
            onClick={() => onAbrir(cita.id, 'validar')}
            className="rounded-lg bg-[#047857] px-3 py-2 text-sm font-medium text-white hover:bg-[#065f46]"
          >
            {cita.recepcion?.pagoReportado ? 'Validar pago' : 'Registrar pago'}
          </button>
        )}
      </div>
    </article>
  );
}
