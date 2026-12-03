'use client';

import { BellIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';

import { useNotificacionesSSE } from '@/lib/notificaciones/use-notificaciones-sse';

const horaCorta = (iso: string): string =>
  new Intl.DateTimeFormat('es-BO', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));

/**
 * La campanita de avisos en vivo (2026-10-12), para recepcion y para el portal
 * del paciente.
 *
 * El punto rojo cuenta los avisos que llegaron desde la ultima vez que se abrio
 * la lista. En recepción se marca cada aviso al abrir su tarea; en el portal
 * del paciente, abrir la lista los da por leídos. La lista es la de esta sesion del
 * navegador: lo que el servidor emitio mientras la pestana estaba abierta (ver
 * `useNotificacionesSSE`).
 *
 * ACCESIBLE SIN RATON: es un boton con `aria-expanded`, la tarjeta se cierra con
 * Escape y devuelve el foco a la campana, y cada aviso nuevo se anuncia por una
 * region `aria-live` aunque la tarjeta este cerrada.
 */
export function Campanita({
  onAbrirConfirmacion,
  onPagoVerificado,
  recepcion = false,
  odontologo = false,
}: {
  readonly onAbrirConfirmacion?: (citaId: string) => void;
  readonly onPagoVerificado?: () => void;
  readonly recepcion?: boolean;
  readonly odontologo?: boolean;
} = {}) {
  const { avisos, noLeidos, marcarLeidos, marcarLeido } =
    useNotificacionesSSE();
  const [abierta, setAbierta] = useState(false);
  const idPanel = useId();
  const contenedor = useRef<HTMLDivElement>(null);
  const boton = useRef<HTMLButtonElement>(null);
  const ultimoPago = useRef<string | null>(null);
  const avisoPago = avisos.find((aviso) => aviso.tipo === 'PAGO_CONFIRMADO');
  useEffect(() => {
    if (!avisoPago || ultimoPago.current === avisoPago.id) return;
    ultimoPago.current = avisoPago.id;
    onPagoVerificado?.();
  }, [avisoPago, onPagoVerificado]);

  // Abierta, todo lo que llegue se da por visto.
  useEffect(() => {
    if (abierta && noLeidos > 0 && !recepcion && !odontologo) {
      marcarLeidos();
    }
  }, [abierta, noLeidos, marcarLeidos, recepcion, odontologo]);

  useEffect(() => {
    if (!abierta) {
      return;
    }
    const alPulsarFuera = (evento: PointerEvent) => {
      if (!contenedor.current?.contains(evento.target as Node)) {
        setAbierta(false);
      }
    };
    const alTeclear = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape') {
        setAbierta(false);
        boton.current?.focus();
      }
    };
    document.addEventListener('pointerdown', alPulsarFuera);
    document.addEventListener('keydown', alTeclear);
    return () => {
      document.removeEventListener('pointerdown', alPulsarFuera);
      document.removeEventListener('keydown', alTeclear);
    };
  }, [abierta]);

  const etiqueta =
    noLeidos === 0 ? 'Notificaciones' : `Notificaciones, ${noLeidos} sin leer`;

  return (
    <div ref={contenedor} className="relative">
      <button
        ref={boton}
        type="button"
        aria-label={etiqueta}
        aria-expanded={abierta}
        aria-controls={idPanel}
        onClick={() => setAbierta((a) => !a)}
        className="relative grid size-9 place-items-center rounded-full text-gray-700 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
      >
        <BellIcon aria-hidden="true" className="size-5" />
        {noLeidos > 0 && (
          <span
            aria-hidden="true"
            data-testid="punto-sin-leer"
            className="absolute -top-0.5 -right-0.5 grid min-w-4.5 place-items-center rounded-full bg-red-600 px-1 text-[10px] leading-4.5 font-bold text-white ring-2 ring-white"
          >
            {noLeidos > 9 ? '9+' : noLeidos}
          </span>
        )}
      </button>

      {/* Anuncia el ultimo aviso a los lectores de pantalla, abierta o no. */}
      <p aria-live="polite" className="sr-only">
        {avisos[0] === undefined
          ? ''
          : `${avisos[0].titulo}. ${avisos[0].mensaje}`}
      </p>

      {abierta && (
        <section
          id={idPanel}
          aria-label="Avisos recientes"
          className="absolute right-0 z-40 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-lg"
        >
          <h2 className="border-b border-gray-100 px-4 py-3 text-sm font-semibold text-gray-900">
            Avisos recientes
          </h2>
          {avisos.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-gray-600">
              Sin avisos por ahora. Apareceran aqui en cuanto lleguen.
            </p>
          ) : (
            <ul className="max-h-96 divide-y divide-gray-100 overflow-y-auto">
              {avisos.map((aviso) => (
                <li key={aviso.id} className="px-4 py-3">
                  {odontologo &&
                  aviso.tipo === 'PRETRIAJE_ADJUNTO' &&
                  aviso.citaId ? (
                    <Link
                      href={`/odontologo/agenda?cita=${encodeURIComponent(aviso.citaId)}&antecedente=1`}
                      prefetch={false}
                      onClick={() => {
                        marcarLeido(aviso.id);
                        setAbierta(false);
                      }}
                      className="-m-2 block rounded-xl p-2 hover:bg-emerald-50 focus-visible:outline-2 focus-visible:outline-emerald-700"
                    >
                      <span className="flex items-start gap-2 text-sm font-semibold text-[#065f46]">
                        {!aviso.leido && (
                          <span
                            aria-label="Sin leer"
                            className="mt-1.5 size-2 shrink-0 rounded-full bg-emerald-600"
                          />
                        )}
                        {aviso.titulo}
                      </span>
                      <span className="mt-1 block whitespace-pre-line text-sm text-slate-600 line-clamp-3">
                        {aviso.mensaje}
                      </span>
                      <span className="mt-2 block text-sm font-medium text-[#047857]">
                        Ver antecedente en agenda →
                      </span>
                    </Link>
                  ) : recepcion ? (
                    <Link
                      href={
                        aviso.tipo.startsWith('REPROGRAMACION')
                          ? '/recepcion/reprogramaciones'
                          : `/recepcion/agenda${aviso.citaId ? `?cita=${encodeURIComponent(aviso.citaId)}&accion=${aviso.tipo === 'PAGO_DECLARADO' ? 'validar' : 'detalle'}` : ''}`
                      }
                      prefetch={false}
                      onClick={() => {
                        marcarLeido(aviso.id);
                        setAbierta(false);
                      }}
                      className="-m-2 block rounded-xl p-2 hover:bg-emerald-50 focus-visible:outline-2 focus-visible:outline-emerald-700"
                    >
                      <span className="flex items-start gap-2 text-sm font-semibold text-slate-900">
                        {!aviso.leido && (
                          <span
                            aria-label="Sin leer"
                            className="mt-1.5 size-2 shrink-0 rounded-full bg-emerald-600"
                          />
                        )}
                        {aviso.titulo}
                      </span>
                      <span className="mt-1 block text-sm text-slate-600">
                        {aviso.mensaje}
                      </span>
                      <span className="mt-2 block text-sm font-medium text-[#047857]">
                        {aviso.tipo === 'PAGO_DECLARADO'
                          ? 'Validar pago'
                          : aviso.tipo.startsWith('REPROGRAMACION')
                            ? 'Revisar solicitud'
                            : 'Ver reserva'}
                      </span>
                    </Link>
                  ) : aviso.tipo === 'PAGO_CONFIRMADO' &&
                    aviso.citaId &&
                    onAbrirConfirmacion ? (
                    <button
                      type="button"
                      onClick={() => {
                        setAbierta(false);
                        // El aviso desaparece al cerrar la bandeja; la campana es
                        // el destino estable para restaurar el foco del modal.
                        boton.current?.focus();
                        onAbrirConfirmacion(aviso.citaId as string);
                      }}
                      className="-m-2 block w-[calc(100%+1rem)] rounded-lg p-2 text-left hover:bg-emerald-50 focus-visible:outline-2 focus-visible:outline-emerald-700"
                    >
                      <span className="block text-sm font-semibold text-[#065f46]">
                        {aviso.titulo}
                      </span>
                      <span className="mt-1 block text-sm text-gray-600">
                        {aviso.mensaje}
                      </span>
                      <span className="mt-2 block text-sm font-medium text-[#047857]">
                        Ver ficha de confirmación
                      </span>
                      <time
                        dateTime={aviso.creadoEn}
                        className="mt-1 block text-xs text-gray-500"
                      >
                        {horaCorta(aviso.creadoEn)}
                      </time>
                    </button>
                  ) : (
                    <>
                      <p className="flex items-baseline justify-between gap-3 text-sm font-medium text-gray-900">
                        <span>{aviso.titulo}</span>
                        <time
                          dateTime={aviso.creadoEn}
                          className="shrink-0 text-xs font-normal text-gray-500"
                        >
                          {horaCorta(aviso.creadoEn)}
                        </time>
                      </p>
                      <p className="mt-0.5 text-sm text-gray-600">
                        {aviso.mensaje}
                      </p>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
