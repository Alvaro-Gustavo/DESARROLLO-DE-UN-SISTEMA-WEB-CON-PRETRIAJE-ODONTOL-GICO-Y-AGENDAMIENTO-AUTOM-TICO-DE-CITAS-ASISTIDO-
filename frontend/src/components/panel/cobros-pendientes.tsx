'use client';

import { useQueryClient } from '@tanstack/react-query';
import { ChevronRightIcon, ReceiptIcon } from 'lucide-react';
import { useMemo, useState } from 'react';

import { DialogoConfirmarPago } from '@/components/agenda/dialogo-confirmar-pago';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { nuevaClaveDeIdempotencia } from '@/lib/api/pagos';
import { formatearDiaLargo, formatearHora } from '@/lib/fecha';
import { formatearImporte } from '@/lib/formato';
import { claves } from '@/lib/query/claves';
import {
  useCitasPorEstado,
  useConfirmarPagoDeReserva,
} from '@/lib/query/use-agenda';
import { useDatosDeMostrador } from '@/lib/query/use-datos-de-mostrador';
import { adelantoDe } from '@/lib/validacion/reserva';
import type { CitaRespuesta } from '@/types/api';

/**
 * Las reservas pendientes de cobro, y su confirmacion, desde el panel.
 *
 * Antes el widget «Pendientes de cobro» era un contador que llevaba a la agenda,
 * y alli habia que encontrar la reserva entre las citas del dia correcto. Ahora
 * se cobra desde aqui, con el MISMO dialogo de la agenda —`DialogoConfirmarPago`—
 * y la misma regla de idempotencia.
 *
 * LA CLAVE DE IDEMPOTENCIA SE CREA AL ABRIR EL AVISO, no al enviar: un doble
 * clic o un reintento tras un timeout llevan la misma clave y el servidor no
 * asienta dos veces (RN-07). Cerrar y volver a abrir es un intento nuevo.
 *
 * NADA CLINICO. Paciente, fecha, tratamiento e importe son lo que recepcion
 * necesita para cobrar. El backend no le envia el triaje vinculado a la cita
 * —ni la clave en el JSON— y esta pantalla no lo espera ni lo menciona.
 */

interface Props {
  readonly abierto: boolean;
  readonly onCambioApertura: (abierto: boolean) => void;
}

interface EnRevision {
  readonly cita: CitaRespuesta;
  readonly clave: string;
}

export function CobrosPendientes({ abierto, onCambioApertura }: Props) {
  const cliente = useQueryClient();
  const [hoy] = useState(() => new Date());
  const [enRevision, setEnRevision] = useState<EnRevision | null>(null);

  // La misma consulta que alimenta el contador: comparten cache.
  const reservas = useCitasPorEstado('RESERVADA');
  const confirmarPago = useConfirmarPagoDeReserva(hoy);

  const citas = useMemo(
    () =>
      [...(reservas.data?.items ?? [])].sort(
        (a, b) =>
          new Date(a.reservaExpiraEn ?? a.fechaHoraInicio).getTime() -
          new Date(b.reservaExpiraEn ?? b.fechaHoraInicio).getTime(),
      ),
    [reservas.data],
  );

  /*
    LOS NOMBRES SE PIDEN SOLO CON EL DIALOGO ABIERTO. El componente vive montado
    en el panel para no perder la reserva en revision al cerrar la lista; sin esta
    condicion, cargar el panel pediria el padron y los catalogos aunque nadie
    fuera a cobrar.
  */
  const visibles = useMemo(() => (abierto ? citas : []), [abierto, citas]);
  const idsDeDoctores = useMemo(
    () => [...new Set(visibles.map((c) => c.doctorId))],
    [visibles],
  );
  const { nombrePorPaciente, nombrePorTratamiento, precioPorTratamiento } =
    useDatosDeMostrador(visibles, idsDeDoctores);

  function confirmar(): void {
    if (enRevision === null) {
      return;
    }

    confirmarPago.mutate(
      { citaId: enRevision.cita.id, claveIdempotencia: enRevision.clave },
      {
        onSuccess: () => {
          setEnRevision(null);
          // El hook actualiza la agenda de hoy; la lista de pendientes y la
          // agenda de otros dias tambien cambiaron.
          void cliente.invalidateQueries({
            queryKey: claves.citasPorEstado('RESERVADA'),
          });
          void cliente.invalidateQueries({ queryKey: ['citas', 'dia'] });
        },
        // Si falla, el aviso sigue abierto con LA MISMA clave para reintentar.
      },
    );
  }

  return (
    <>
      <Dialog
        open={abierto && enRevision === null}
        onOpenChange={onCambioApertura}
      >
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ReceiptIcon
                aria-hidden="true"
                className="size-5 text-amber-600"
              />
              Pendientes de cobro
            </DialogTitle>
            <DialogDescription>
              Reservas cuyo adelanto todavia no se verifico, la que vence antes
              primero. Elija una para confirmar su pago.
            </DialogDescription>
          </DialogHeader>

          {reservas.isPending ? (
            <p className="text-sm text-muted-foreground">
              Cargando reservas...
            </p>
          ) : citas.length === 0 ? (
            <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-700">
              No hay reservas pendientes de cobro.
            </p>
          ) : (
            <ul className="list-none space-y-2 p-0">
              {citas.map((cita) => {
                const precio = precioPorTratamiento.get(cita.tipoTratamientoId);
                const adelanto =
                  precio === undefined ? null : adelantoDe(precio);

                return (
                  <li key={cita.id}>
                    <button
                      type="button"
                      onClick={() =>
                        setEnRevision({
                          cita,
                          clave: nuevaClaveDeIdempotencia(),
                        })
                      }
                      className="flex w-full items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 text-left transition hover:border-amber-300 hover:bg-amber-50/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                    >
                      <span className="min-w-0 grow">
                        <span className="block truncate text-sm font-medium text-foreground">
                          {nombrePorPaciente.get(cita.pacienteId) ?? 'Paciente'}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {formatearDiaLargo(new Date(cita.fechaHoraInicio))},{' '}
                          {formatearHora(cita.fechaHoraInicio)} ·{' '}
                          {nombrePorTratamiento.get(cita.tipoTratamientoId) ??
                            'Tratamiento'}
                        </span>
                        {cita.reservaExpiraEn !== null && (
                          <span className="block text-xs text-amber-800">
                            Vence{' '}
                            {formatearDiaLargo(new Date(cita.reservaExpiraEn))},{' '}
                            {formatearHora(cita.reservaExpiraEn)}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-sm font-semibold tabular-nums text-emerald-800">
                        {adelanto === null ? '—' : formatearImporte(adelanto)}
                      </span>
                      <ChevronRightIcon
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </DialogContent>
      </Dialog>

      <DialogoConfirmarPago
        cita={enRevision?.cita ?? null}
        abierto={enRevision !== null}
        onCambioApertura={(abiertoAviso) => {
          // Cerrar el aviso vuelve a la lista; no cierra el flujo entero.
          if (!abiertoAviso) setEnRevision(null);
        }}
        nombrePaciente={
          enRevision === null
            ? undefined
            : nombrePorPaciente.get(enRevision.cita.pacienteId)
        }
        nombreTratamiento={
          enRevision === null
            ? undefined
            : nombrePorTratamiento.get(enRevision.cita.tipoTratamientoId)
        }
        precioBase={
          enRevision === null
            ? undefined
            : precioPorTratamiento.get(enRevision.cita.tipoTratamientoId)
        }
        onConfirmar={confirmar}
        enviando={confirmarPago.isPending}
      />
    </>
  );
}
