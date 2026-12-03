'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AvisoDeReserva, DistintivoDeEstado } from './aviso-de-reserva';
import { PagoDeReserva } from './pago-de-reserva';
import { SolicitarReprogramacion } from './solicitar-reprogramacion';
import { enlacePaciente, type FiltroCitas } from './navegacion-paciente';
import type { CitaRespuesta, MiSolicitudReprogramacion } from '@/types/api';

const ESTADO_PARA_EL_PACIENTE: Record<CitaRespuesta['estado'], string> = {
  /*
    RESERVADA dicha al titular es «pendiente de pago», no «reservada»: lo que
    necesita saber no es como se llama el estado, sino que le falta hacer algo.
  */
  RESERVADA: 'Pendiente de pago',
  AGENDADA: 'Agendada',
  CONFIRMADA: 'Confirmada',
  CHECKIN: 'En recepcion',
  EN_ATENCION: 'En consulta',
  COMPLETADA: 'Atendida',
  CANCELADA: 'Cancelada',
  NO_ASISTIO: 'No registrada su asistencia',
  /*
    EXPIRADA es la que mas cuidado pide: el paciente no hizo nada mal, se le paso
    el plazo. «Expirada» a secas sonaria a sancion; esto dice que puede reservar
    otra vez, que es la accion que le queda.
  */
  EXPIRADA: 'Reserva vencida, puede volver a reservar',
};

const ESTADOS_ACTIVOS: ReadonlySet<CitaRespuesta['estado']> = new Set([
  'RESERVADA',
  'AGENDADA',
  'CONFIRMADA',
  'CHECKIN',
  'EN_ATENCION',
]);

function formatearInstante(iso: string): string {
  return new Date(iso).toLocaleString('es-BO', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const FILTROS = [
  { id: 'proximas', etiqueta: 'Próximas / Agendadas' },
  { id: 'pendientes', etiqueta: 'Pendientes de pago' },
  { id: 'historial', etiqueta: 'Historial' },
] as const;

export function CitasPaciente({
  citas,
  especialidades,
  solicitudPorCita,
  filtro,
  onVerConfirmacion,
}: {
  readonly citas: readonly CitaRespuesta[];
  readonly especialidades: ReadonlyMap<string, string>;
  readonly solicitudPorCita: ReadonlyMap<string, MiSolicitudReprogramacion>;
  readonly filtro: FiltroCitas;
  readonly onVerConfirmacion?: (citaId: string) => void;
}) {
  const [pagina, setPagina] = useState(1);
  const filtradas = citas
    .filter((cita) =>
      filtro === 'pendientes'
        ? cita.estado === 'RESERVADA'
        : filtro === 'historial'
          ? !ESTADOS_ACTIVOS.has(cita.estado)
          : ESTADOS_ACTIVOS.has(cita.estado),
    )
    .sort((a, b) =>
      filtro === 'historial'
        ? b.fechaHoraInicio.localeCompare(a.fechaHoraInicio)
        : a.fechaHoraInicio.localeCompare(b.fechaHoraInicio),
    );
  const paginas = Math.max(1, Math.ceil(filtradas.length / 6));
  const actual = Math.min(pagina, paginas);
  const visibles = filtradas.slice((actual - 1) * 6, actual * 6);
  return (
    <section
      aria-label="Sus citas"
      className="mt-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
    >
      <h2 className="text-xl font-semibold text-gray-900">Mis citas</h2>
      <nav aria-label="Filtrar mis citas" className="mt-4 flex flex-wrap gap-2">
        {FILTROS.map(({ id, etiqueta }) => (
          <Link
            key={id}
            href={enlacePaciente('citas', id)}
            scroll={false}
            aria-current={filtro === id ? 'page' : undefined}
            className={`rounded-full border px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-emerald-700 ${filtro === id ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}
          >
            {etiqueta}
          </Link>
        ))}
      </nav>

      {filtradas.length === 0 ? (
        <p className="mt-2 text-sm text-gray-600">
          No hay citas en esta categoría.
        </p>
      ) : (
        <ul className="mt-3 list-none space-y-2 p-0">
          {visibles.map((cita) => (
            <li
              key={cita.id}
              className={`rounded-xl border-l-4 bg-slate-50 px-4 py-3 ${
                cita.estado === 'RESERVADA'
                  ? 'border-l-amber-500'
                  : ESTADOS_ACTIVOS.has(cita.estado)
                    ? 'border-l-emerald-600'
                    : 'border-l-slate-300'
              }`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-gray-900 first-letter:uppercase">
                  {formatearInstante(cita.fechaHoraInicio)}
                </span>
                <span className="flex items-center gap-2 text-sm text-gray-600">
                  <DistintivoDeEstado
                    estado={cita.estado}
                    texto={ESTADO_PARA_EL_PACIENTE[cita.estado]}
                  />
                  <span>{cita.duracionMinutos} min</span>
                </span>
              </div>

              {especialidades.get(cita.doctorId) !== undefined && (
                <p className="mt-0.5 text-sm text-gray-600">
                  {especialidades.get(cita.doctorId)}
                </p>
              )}

              <AvisoDeReserva cita={cita} />

              <PagoDeReserva cita={cita} />

              {cita.confirmacion && onVerConfirmacion && (
                <button
                  type="button"
                  onClick={() => onVerConfirmacion(cita.id)}
                  className="mt-3 rounded-lg border border-emerald-200 px-3 py-2 text-sm font-medium text-[#047857] hover:bg-emerald-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                >
                  Ver ficha de confirmación
                </button>
              )}

              <SolicitarReprogramacion
                cita={cita}
                solicitud={solicitudPorCita.get(cita.id)}
              />
            </li>
          ))}
        </ul>
      )}

      {paginas > 1 && (
        <nav
          aria-label="Páginas de citas"
          className="mt-5 flex flex-wrap items-center justify-between gap-3"
        >
          <button
            type="button"
            disabled={actual === 1}
            onClick={() => setPagina(actual - 1)}
            className="rounded-lg border px-4 py-2 text-sm disabled:opacity-40"
          >
            Anterior
          </button>
          <span className="text-sm text-slate-600">
            Página {actual} de {paginas}
          </span>
          <button
            type="button"
            disabled={actual === paginas}
            onClick={() => setPagina(actual + 1)}
            className="rounded-lg border px-4 py-2 text-sm disabled:opacity-40"
          >
            Siguiente
          </button>
        </nav>
      )}
      <p className="mt-3 text-sm text-gray-600">
        Para conocer el tratamiento exacto de cada cita, consulte en recepcion.
      </p>
    </section>
  );
}
