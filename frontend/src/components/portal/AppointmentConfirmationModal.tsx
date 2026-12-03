'use client';

import {
  CheckCircle2Icon,
  Clock3Icon,
  DownloadIcon,
  Loader2Icon,
  PrinterIcon,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { useRef, useState, useSyncExternalStore } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { formatearImporte } from '@/lib/formato';
import type { CitaRespuesta, FichaConfirmacionCita } from '@/types/api';
import styles from './AppointmentConfirmationModal.module.css';
import { descargarPdfConfirmacion } from '@/lib/portal/pdf-confirmacion';

interface Props {
  readonly open: boolean;
  readonly cita: CitaRespuesta | null;
  readonly cargando?: boolean;
  readonly error?: string | null;
  readonly onCerrar: () => void;
  readonly onReintentar?: () => void;
}

const importe = (valor: string | null) =>
  valor === null ? 'No disponible' : formatearImporte(valor);
const suscribirMontaje = () => () => undefined;
const legible = (valor: string) =>
  valor.charAt(0) + valor.slice(1).toLowerCase().replaceAll('_', ' ');

function Ficha({
  cita,
  datos,
}: {
  readonly cita: CitaRespuesta;
  readonly datos: FichaConfirmacionCita;
}) {
  const fecha = new Date(cita.fechaHoraInicio);
  const referencia = cita.id.replaceAll('-', '').slice(0, 12).toUpperCase();
  return (
    <article className="overflow-hidden rounded-2xl border border-emerald-100 bg-white text-base text-slate-900">
      <header className="flex flex-wrap items-start justify-between gap-4 bg-[#047857] p-5 text-white sm:p-6">
        <div>
          <p className="text-lg font-bold tracking-wide">Duo Dent</p>
          <h2 className="mt-1 text-2xl font-semibold">Ficha de confirmación</h2>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full bg-emerald-100 px-3 py-2 text-sm font-semibold text-[#065f46]">
          <CheckCircle2Icon aria-hidden="true" className="size-4" />
          Cita asegurada
        </span>
      </header>
      <div className="space-y-5 p-5 sm:p-6">
        <section className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-[#065f46]">
          <CheckCircle2Icon
            aria-hidden="true"
            className="mt-0.5 size-5 shrink-0"
          />
          <p>
            <strong>Pago verificado</strong> —{' '}
            {datos.porcentaje === 100
              ? 'Su pago total del 100%'
              : 'Su adelanto del 30%'}{' '}
            fue confirmado por recepción y su horario quedó asegurado.
          </p>
        </section>
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          {[
            ['Paciente', datos.paciente],
            [
              'Tratamiento',
              `${datos.tratamiento} (${cita.duracionMinutos} min)`,
            ],
            [
              'Fecha',
              fecha.toLocaleDateString('es-BO', {
                timeZone: 'America/La_Paz',
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                year: 'numeric',
              }),
            ],
            [
              'Hora',
              fecha.toLocaleTimeString('es-BO', {
                timeZone: 'America/La_Paz',
                hour: 'numeric',
                minute: '2-digit',
                hour12: true,
              }),
            ],
            [
              'Profesional',
              datos.profesional ??
                'Nombre no publicado · consulte en recepción',
            ],
            ['Especialidad', legible(datos.especialidad)],
          ].map(([etiqueta, valor]) => (
            <div key={etiqueta} className="min-w-0">
              <dt className="text-sm font-medium text-slate-500">{etiqueta}</dt>
              <dd className="mt-1 break-words font-medium first-letter:uppercase">
                {valor}
              </dd>
            </div>
          ))}
        </dl>
        <section
          aria-label="Resumen de pago"
          className="rounded-xl border border-slate-200 bg-slate-50 p-4"
        >
          <h3 className="mb-3 font-semibold">Resumen de pago</h3>
          <dl className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt>
                {datos.porcentaje === 100
                  ? 'Pago total recibido (100%)'
                  : 'Adelanto pagado (30%)'}
              </dt>
              <dd className="font-semibold text-[#065f46]">
                {importe(datos.adelanto)}{' '}
                {datos.adelanto !== null && (
                  <span className="text-sm font-medium">(Verificado)</span>
                )}
              </dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt>Saldo pendiente en consulta</dt>
              <dd className="font-semibold">{importe(datos.saldo)}</dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-slate-200 pt-3">
              <dt className="font-semibold">Total del tratamiento</dt>
              <dd className="font-bold">{importe(datos.total)}</dd>
            </div>
          </dl>
          {(datos.total === null || datos.adelanto === null) && (
            <p className="mt-3 text-sm text-slate-600">
              Esta confirmación es anterior al registro de importes de la ficha.
              Consulte en recepción los montos que figuran como no disponibles.
            </p>
          )}
        </section>
        <section className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950">
          <Clock3Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <p>
            <strong>Puntualidad:</strong> Por favor, pase por la clínica en el
            horario reservado (se recomienda llegar 10 minutos antes). Evitemos
            retrasos para garantizar su atención sin contratiempos.
          </p>
        </section>
        <footer className="border-t border-slate-100 pt-4 text-sm text-slate-600">
          <p>
            Referencia de cita:{' '}
            <strong className="font-mono text-[#065f46]">{referencia}</strong>
          </p>
          <p className="mt-1 break-all">ID de reserva: {cita.id}</p>
          <p className="mt-1">
            Pago verificado el{' '}
            {new Date(datos.verificadoEn).toLocaleString('es-BO', {
              timeZone: 'America/La_Paz',
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
            .
          </p>
        </footer>
      </div>
    </article>
  );
}

export function AppointmentConfirmationModal({
  open,
  cita,
  cargando = false,
  error = null,
  onCerrar,
  onReintentar,
}: Props) {
  const titulo = useRef<HTMLHeadingElement>(null);
  const [descargando, setDescargando] = useState(false);
  const [errorDescarga, setErrorDescarga] = useState<string | null>(null);
  const descargaEnCurso = useRef(false);
  async function descargar() {
    if (!cita?.confirmacion || descargaEnCurso.current) return;
    descargaEnCurso.current = true;
    setDescargando(true);
    setErrorDescarga(null);
    try {
      await descargarPdfConfirmacion(cita);
    } catch {
      setErrorDescarga('No se pudo descargar el PDF. Intente de nuevo.');
    } finally {
      descargaEnCurso.current = false;
      setDescargando(false);
    }
  }
  const montado = useSyncExternalStore(
    suscribirMontaje,
    () => true,
    () => false,
  );
  const datos = !cargando && !error ? cita?.confirmacion : null;
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(abierto) => {
          if (!abierto) onCerrar();
        }}
      >
        <DialogContent
          initialFocus={titulo}
          showCloseButton={false}
          className="max-h-[90dvh] gap-0 overflow-y-auto rounded-2xl bg-white p-0 sm:max-w-3xl"
        >
          <DialogTitle ref={titulo} tabIndex={-1} className="sr-only">
            Ficha de confirmación de cita
          </DialogTitle>
          <DialogDescription className="sr-only">
            Detalles del horario reservado y del adelanto verificado por
            recepción.
          </DialogDescription>
          {cargando ? (
            <p role="status" className="p-6 text-base text-slate-600">
              Cargando la ficha de su cita…
            </p>
          ) : error ? (
            <div className="p-6">
              <p role="alert" className="text-base text-red-800">
                {error}
              </p>
              {onReintentar && (
                <Button
                  className="mt-4"
                  variant="outline"
                  onClick={onReintentar}
                >
                  Reintentar
                </Button>
              )}
            </div>
          ) : cita && datos ? (
            <Ficha cita={cita} datos={datos} />
          ) : (
            <p role="status" className="p-6 text-base text-slate-700">
              Esta cita no tiene una confirmación de pago vigente. Revise su
              estado en «Mis citas» o consulte en recepción.
            </p>
          )}
          <div className="sticky bottom-0 z-10 flex flex-wrap justify-end gap-3 border-t border-slate-100 bg-white p-4 sm:px-6">
            {errorDescarga && (
              <p role="alert" className="w-full text-sm text-red-800">
                {errorDescarga}
              </p>
            )}
            <Button type="button" variant="outline" onClick={onCerrar}>
              Cerrar
            </Button>
            {cita && datos && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => window.print()}
                >
                  <PrinterIcon aria-hidden="true" className="size-4" />
                  Imprimir
                </Button>
                <Button
                  type="button"
                  disabled={descargando}
                  className="bg-[#047857] text-white hover:bg-[#065f46]"
                  onClick={() => void descargar()}
                >
                  {descargando ? (
                    <Loader2Icon
                      aria-hidden="true"
                      className="size-4 animate-spin"
                    />
                  ) : (
                    <DownloadIcon aria-hidden="true" className="size-4" />
                  )}
                  {descargando ? 'Preparando PDF…' : 'Descargar PDF'}
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
      {open &&
        cita &&
        datos &&
        montado &&
        createPortal(
          <div
            className={styles.printRoot}
            data-print-confirmation
            aria-hidden="true"
          >
            <Ficha cita={cita} datos={datos} />
          </div>,
          document.body,
        )}
    </>
  );
}
