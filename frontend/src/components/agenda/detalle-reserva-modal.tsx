'use client';
import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { obtenerMiCita } from '@/lib/api/reservas';
import {
  confirmarPagoDeReserva,
  nuevaClaveDeIdempotencia,
} from '@/lib/api/pagos';
import { mantenerPagoPendiente } from '@/lib/api/recepcion-presencial';
import { cambiarEstadoDeCita } from '@/lib/api/recepcion';
import { adelantoDe } from '@/lib/validacion/reserva';
import { formatearImporte } from '@/lib/formato';
import { formatearFechaYHora } from '@/lib/fecha';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { AvisoDeReserva } from '@/components/portal/aviso-de-reserva';
import { EstadoRecepcion } from './cita-recepcion-card';
import type { CitaRespuesta, EstadoCita } from '@/types/api';

export function DetalleReservaModal({
  id,
  accion,
  onCerrar,
  onGuardada,
}: {
  readonly id: string;
  readonly accion: string;
  readonly onCerrar: () => void;
  readonly onGuardada: (cita: CitaRespuesta, mostrarFicha?: boolean) => void;
}) {
  const cita = useQuery({
    queryKey: ['recepcion', 'detalle', id],
    queryFn: ({ signal }) => obtenerMiCita(id, signal),
    staleTime: 0,
    retry: false,
  });
  const [clave] = useState(nuevaClaveDeIdempotencia);
  const [observacion, setObservacion] = useState('');
  const [cancelando, setCancelando] = useState(false);
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const intervalo = window.setInterval(() => setAhora(Date.now()), 1000);
    return () => window.clearInterval(intervalo);
  }, []);
  const operacion = useMutation({
    mutationFn: async (tipo: 'confirmar' | 'mantener' | EstadoCita) => {
      if (tipo === 'confirmar') await confirmarPagoDeReserva(id, clave);
      else if (tipo === 'mantener')
        await mantenerPagoPendiente(id, observacion);
      else await cambiarEstadoDeCita(id, tipo);
      return obtenerMiCita(id);
    },
    onSuccess: (actualizada, tipo) =>
      onGuardada(actualizada, tipo === 'confirmar'),
  });
  const c = cita.data;
  const precio = c?.recepcion?.precioBase;
  const vencida =
    c?.reservaExpiraEn && new Date(c.reservaExpiraEn).getTime() <= ahora;
  return (
    <Dialog
      open
      onOpenChange={(abierto) => {
        if (!abierto && !operacion.isPending) onCerrar();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="max-h-[90dvh] overflow-y-auto bg-white sm:max-w-xl"
      >
        <DialogTitle className="text-xl text-[#065f46]">
          {accion === 'validar'
            ? 'Validación de pago'
            : 'Detalle de la reserva'}
        </DialogTitle>
        <DialogDescription>
          Revise el paciente, el horario y el importe antes de registrar una
          acción.
        </DialogDescription>
        {cita.isPending ? (
          <p role="status">Cargando reserva…</p>
        ) : cita.isError ? (
          <div role="alert">
            {mensajeParaUsuario(cita.error)}
            <Button variant="outline" onClick={() => void cita.refetch()}>
              Reintentar
            </Button>
          </div>
        ) : (
          c && (
            <>
              <EstadoRecepcion cita={c} />
              <dl className="grid gap-3 text-base sm:grid-cols-2">
                {[
                  ['Paciente', c.recepcion?.nombrePaciente],
                  ['Tratamiento', c.recepcion?.tratamiento],
                  ['Fecha y hora', formatearFechaYHora(c.fechaHoraInicio)],
                  [
                    'Profesional',
                    c.recepcion?.profesional ?? c.recepcion?.especialidad,
                  ],
                  ['Teléfono / WhatsApp', c.recepcion?.telefono],
                  ['Nota de recepción', c.recepcion?.nota],
                ].map(([etiqueta, valor]) => (
                  <div key={etiqueta}>
                    <dt className="text-sm text-slate-500">{etiqueta}</dt>
                    <dd className="mt-1 break-words font-medium text-slate-900">
                      {valor || 'Sin registrar'}
                    </dd>
                  </div>
                ))}
              </dl>
              <AvisoDeReserva cita={c} />
              {c.estado === 'RESERVADA' && (
                <>
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                    <p className="text-sm text-[#065f46]">
                      Adelanto esperado (30%)
                    </p>
                    <p className="mt-1 text-2xl font-bold text-[#065f46]">
                      {precio
                        ? formatearImporte(adelantoDe(precio) ?? precio)
                        : 'Importe no disponible'}
                    </p>
                  </div>
                  <label className="text-sm font-medium text-slate-700">
                    Observación de la revisión (opcional)
                    <textarea
                      maxLength={500}
                      value={observacion}
                      onChange={(e) => setObservacion(e.target.value)}
                      className="mt-2 block w-full rounded-xl border border-slate-300 p-3 text-base"
                      placeholder="Por ejemplo: comprobante no coincide; se mantiene pendiente."
                    />
                  </label>
                  {c.recepcion?.observacion && (
                    <p className="text-sm text-slate-600">
                      Última revisión: {c.recepcion.observacion}
                    </p>
                  )}
                  <Button
                    disabled={operacion.isPending || !!vencida || !precio}
                    className="bg-[#047857] text-white hover:bg-[#065f46]"
                    onClick={() => operacion.mutate('confirmar')}
                  >
                    {operacion.isPending
                      ? 'Guardando…'
                      : 'Confirmar pago y asegurar cita'}
                  </Button>
                  <Button
                    disabled={operacion.isPending}
                    variant="outline"
                    onClick={() => operacion.mutate('mantener')}
                  >
                    Mantener pendiente / Rechazar comprobante
                  </Button>
                </>
              )}
              {c.confirmacion && (
                <Button variant="outline" onClick={() => onGuardada(c)}>
                  Ver ficha de confirmación
                </Button>
              )}
              {c.transicionesPermitidas
                .filter((e) =>
                  [
                    'CONFIRMADA',
                    'CHECKIN',
                    'EN_ATENCION',
                    'COMPLETADA',
                    'NO_ASISTIO',
                  ].includes(e),
                )
                .map((e) => (
                  <Button
                    key={e}
                    variant="outline"
                    disabled={operacion.isPending}
                    onClick={() => operacion.mutate(e)}
                  >
                    {
                      (
                        {
                          CONFIRMADA: 'Confirmar asistencia',
                          CHECKIN: 'Registrar llegada',
                          EN_ATENCION: 'Pasar a atención',
                          COMPLETADA: 'Completar cita',
                          NO_ASISTIO: 'Registrar inasistencia',
                        } as Record<string, string>
                      )[e]
                    }
                  </Button>
                ))}
              {c.transicionesPermitidas.includes('CANCELADA') && (
                <div className="rounded-xl border border-red-100 p-3">
                  {cancelando && (
                    <p className="mb-3 text-sm text-red-800">
                      ¿Confirma que desea cancelar esta cita y liberar el
                      horario?
                    </p>
                  )}
                  <Button
                    variant="outline"
                    disabled={operacion.isPending}
                    className="text-red-800"
                    onClick={() =>
                      cancelando
                        ? operacion.mutate('CANCELADA')
                        : setCancelando(true)
                    }
                  >
                    {cancelando
                      ? 'Sí, cancelar y liberar horario'
                      : 'Cancelar / Liberar horario'}
                  </Button>
                </div>
              )}
            </>
          )
        )}
        {operacion.isError && (
          <p
            role="alert"
            className="rounded-xl bg-red-50 p-3 text-sm text-red-800"
          >
            {mensajeParaUsuario(operacion.error)}
          </p>
        )}
        <Button
          variant="outline"
          disabled={operacion.isPending}
          onClick={onCerrar}
        >
          Cerrar
        </Button>
      </DialogContent>
    </Dialog>
  );
}
