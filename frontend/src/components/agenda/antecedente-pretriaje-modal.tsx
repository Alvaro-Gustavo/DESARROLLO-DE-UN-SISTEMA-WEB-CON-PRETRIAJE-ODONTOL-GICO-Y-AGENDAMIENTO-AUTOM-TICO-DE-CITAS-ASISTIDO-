'use client';
import Link from 'next/link';
import { useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { especialidadLegible } from '@/lib/api/recepcion-presencial';
import { formatearFechaYHora } from '@/lib/fecha';
import type { CitaRespuesta } from '@/types/api';

export function PretriajeBadge({ urgencia }: { readonly urgencia: string }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${urgencia === 'ALTA' ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-[#065f46]'}`}
    >
      {urgencia === 'ALTA' ? 'Pretriaje · Urgencia alta' : 'Con pretriaje'}
    </span>
  );
}

export function AntecedentePretriajeModal({
  cita,
  nombrePaciente,
  nombreTratamiento,
  cargando,
  error,
  onReintentar,
  onCerrar,
}: {
  readonly cita?: CitaRespuesta;
  readonly nombrePaciente?: string;
  readonly nombreTratamiento?: string;
  readonly cargando: boolean;
  readonly error?: string;
  readonly onReintentar: () => void;
  readonly onCerrar: () => void;
}) {
  const triaje = cita?.triaje;
  const titulo = useRef<HTMLHeadingElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCerrar();
      }}
    >
      <DialogContent
        initialFocus={titulo}
        showCloseButton={false}
        className="max-h-[92dvh] overflow-y-auto rounded-2xl bg-white sm:max-w-2xl"
      >
        <DialogTitle
          ref={titulo}
          tabIndex={-1}
          className="text-xl text-[#065f46] outline-none"
        >
          Antecedente de pretriaje
        </DialogTitle>
        <DialogDescription>
          Información previa a la consulta, disponible para el profesional
          asignado.
        </DialogDescription>
        {cargando ? (
          <p role="status" className="py-8 text-center text-slate-600">
            Cargando antecedente…
          </p>
        ) : error ? (
          <div role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">
            <p>{error}</p>
            <Button variant="outline" className="mt-3" onClick={onReintentar}>
              Reintentar
            </Button>
          </div>
        ) : !triaje || !cita ? (
          <p
            role="status"
            className="rounded-xl bg-slate-50 p-4 text-slate-700"
          >
            Esta cita no tiene un antecedente de pretriaje disponible para su
            cuenta.
          </p>
        ) : (
          <>
            <header className="space-y-2 rounded-xl bg-emerald-50 p-4">
              <p className="text-lg font-semibold text-[#065f46]">
                {nombrePaciente ?? 'Cargando nombre del paciente…'}
              </p>
              <p className="text-sm text-slate-700">
                {nombreTratamiento ?? 'Cargando tratamiento…'} ·{' '}
                {formatearFechaYHora(cita.fechaHoraInicio)}
              </p>
              <span
                className={`inline-flex rounded-full px-3 py-1 text-sm font-semibold ${triaje.urgencia === 'ALTA' ? 'bg-red-100 text-red-900' : 'bg-emerald-100 text-[#065f46]'}`}
              >
                Urgencia {triaje.urgencia.toLowerCase()}
              </span>
            </header>
            <section className="rounded-xl border border-emerald-200 p-4 sm:p-5">
              <h3 className="mb-3 font-semibold text-[#065f46]">
                Motivo descrito por el paciente
              </h3>
              <p className="whitespace-pre-wrap break-words text-base leading-relaxed text-slate-900">
                {triaje.descripcionOriginal ??
                  'El texto original no se conservó en este pretriaje anterior. Revise la orientación y consulte el motivo con el paciente.'}
              </p>
            </section>
            <section className="space-y-3 rounded-xl bg-slate-50 p-4">
              <h3 className="font-semibold text-slate-900">
                Orientación automática generada
              </h3>
              <dl className="space-y-3 text-sm">
                <div>
                  <dt className="text-slate-500">Especialidad sugerida</dt>
                  <dd className="mt-1 font-medium text-slate-900">
                    {especialidadLegible(triaje.especialidadSugerida)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Motivo orientativo</dt>
                  <dd className="mt-1 whitespace-pre-wrap break-words leading-relaxed text-slate-800">
                    {triaje.razonamientoOrientativo}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Referencia del pretriaje</dt>
                  <dd className="mt-1 break-all font-mono text-xs text-slate-700">
                    {triaje.referencia}
                  </dd>
                </div>
              </dl>
            </section>
            <p className="text-sm leading-relaxed text-slate-600">
              Información orientativa reportada por el paciente antes de la
              consulta. No constituye un diagnóstico clínico.
            </p>
          </>
        )}
        <footer className="sticky bottom-0 flex flex-wrap justify-end gap-3 border-t border-slate-100 bg-white py-3">
          {triaje && cita && (
            <Link
              className="rounded-lg bg-[#047857] px-4 py-2 text-sm font-medium text-white hover:bg-[#065f46]"
              href={`/odontologo/historial/${encodeURIComponent(cita.pacienteId)}`}
            >
              Ficha clínica / Odontograma
            </Link>
          )}
          <Button variant="outline" onClick={onCerrar}>
            Cerrar
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
