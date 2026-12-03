'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlusIcon, RefreshCwIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useDoctores } from '@/lib/query/use-agenda';
import {
  listarCitasRecepcion,
  especialidadLegible,
} from '@/lib/api/recepcion-presencial';
import { obtenerMiCita } from '@/lib/api/reservas';
import { aClaveDeDia, desdeClaveDeDia, limitesDelDia } from '@/lib/fecha';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { NavegadorDeFecha } from './navegador-de-fecha';
import { CitaRecepcionCard } from './cita-recepcion-card';
import { PendientesAtencion } from './pendientes-atencion';
import { WalkInBookingDrawer } from './walk-in-booking-drawer';
import { DetalleReservaModal } from './detalle-reserva-modal';
import { AppointmentConfirmationModal } from '@/components/portal/AppointmentConfirmationModal';
import type { CitaRespuesta } from '@/types/api';

export function ReceptionAgendaView() {
  const router = useRouter();
  const parametros = useSearchParams();
  const cliente = useQueryClient();
  const [dia, setDia] = useState(() => new Date());
  const [doctor, setDoctor] = useState('todos');
  const [filtro, setFiltro] = useState('todas');
  const [abierto, setAbierto] = useState(false);
  const [ficha, setFicha] = useState<CitaRespuesta | null>(null);
  const [seleccion, setSeleccion] = useState<{
    id: string;
    accion: string;
  } | null>(null);
  const idAviso = parametros.get('cita');
  const accionAviso =
    parametros.get('accion') === 'validar' ? 'validar' : 'detalle';
  const ultimoAviso = useRef('');
  const doctores = useDoctores();
  const agenda = useQuery({
    queryKey: ['recepcion', 'agenda', aClaveDeDia(dia)],
    queryFn: ({ signal }) => listarCitasRecepcion(limitesDelDia(dia), signal),
    refetchInterval: 15000,
  });
  const hoy = useQuery({
    queryKey: ['recepcion', 'agenda', aClaveDeDia(new Date())],
    queryFn: ({ signal }) =>
      listarCitasRecepcion(limitesDelDia(new Date()), signal),
    refetchInterval: 15000,
  });
  const pendientes = useQuery({
    queryKey: ['recepcion', 'pendientes'],
    queryFn: ({ signal }) =>
      listarCitasRecepcion({ estado: 'RESERVADA' }, signal),
    refetchInterval: 15000,
  });
  const destino = useQuery({
    queryKey: ['recepcion', 'detalle', idAviso],
    queryFn: ({ signal }) => obtenerMiCita(idAviso!, signal),
    enabled: !!idAviso,
    retry: false,
    staleTime: 0,
  });
  useEffect(() => {
    if (!idAviso) {
      ultimoAviso.current = '';
      return;
    }
    const token = `${idAviso}:${accionAviso}`;
    if (!destino.data || ultimoAviso.current === token) return;
    ultimoAviso.current = token;
    setDia(
      desdeClaveDeDia(aClaveDeDia(new Date(destino.data.fechaHoraInicio))),
    );
    setDoctor('todos');
    setFiltro('todas');
    setSeleccion({ id: idAviso, accion: accionAviso });
  }, [idAviso, accionAviso, destino.data]);
  useEffect(() => {
    if (idAviso && agenda.data?.some((c) => c.id === idAviso))
      document
        .getElementById(`cita-${idAviso}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [idAviso, agenda.data]);
  function abrir(id: string, accion: 'detalle' | 'validar') {
    router.push(
      `/recepcion/agenda?cita=${encodeURIComponent(id)}&accion=${accion}`,
      { scroll: false },
    );
  }
  function cerrarDetalle() {
    setSeleccion(null);
    router.replace('/recepcion/agenda', { scroll: false });
  }
  function actualizar() {
    void cliente.invalidateQueries();
  }
  function guardada(cita: CitaRespuesta, mostrarFicha = true) {
    setAbierto(false);
    cerrarDetalle();
    actualizar();
    setDia(new Date(cita.fechaHoraInicio));
    if (mostrarFicha && cita.confirmacion) setFicha(cita);
  }
  const citas = agenda.data ?? [];
  const visibles = citas.filter(
    (c) =>
      (doctor === 'todos' || doctor === c.doctorId) &&
      (filtro === 'todas' ||
        (filtro === 'confirmadas' &&
          ['AGENDADA', 'CONFIRMADA'].includes(c.estado)) ||
        (filtro === 'pendientes' && c.estado === 'RESERVADA')),
  );
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-[#047857]">
            Recepción · Duo Dent
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900 sm:text-3xl">
            Agenda del consultorio
          </h1>
          <p className="mt-2 max-w-2xl text-base text-slate-600">
            Gestione las citas presenciales y web de todos los odontólogos en
            una sola vista.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={actualizar}>
            <RefreshCwIcon
              aria-hidden
              className={`size-4 ${agenda.isFetching ? 'animate-spin' : ''}`}
            />
            Actualizar
          </Button>
          <Button
            className="bg-[#047857] text-white hover:bg-[#065f46]"
            onClick={() => setAbierto(true)}
            disabled={doctores.isPending || doctores.isError}
          >
            <CalendarPlusIcon aria-hidden className="size-4" />
            Agendar cita
          </Button>
        </div>
      </header>
      <nav
        aria-label="Resumen rápido del día"
        className="grid gap-3 sm:grid-cols-3"
      >
        {[
          { id: 'todas', titulo: 'Citas hoy', valor: hoy.data?.length },
          {
            id: 'confirmadas',
            titulo: 'Confirmadas hoy',
            valor: hoy.data?.filter((c) =>
              ['AGENDADA', 'CONFIRMADA'].includes(c.estado),
            ).length,
          },
          {
            id: 'pendientes',
            titulo: 'Pendientes de pago / por verificar',
            valor: pendientes.data?.length,
          },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              if (item.id !== 'pendientes') {
                setDia(new Date());
                setFiltro(item.id);
              } else {
                setFiltro('pendientes');
                document
                  .getElementById('pendientes-agenda')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }
            }}
            className={`flex items-center justify-between gap-3 rounded-2xl border p-4 text-left transition-colors hover:border-emerald-400 ${item.id === 'pendientes' && item.valor ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-white'}`}
          >
            <span className="text-sm font-medium text-slate-700">
              {item.titulo}
            </span>
            <strong className="text-2xl tabular-nums text-[#065f46]">
              {item.valor ?? '—'}
            </strong>
          </button>
        ))}
      </nav>
      {(destino.isError || hoy.isError) && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 p-4 text-sm text-red-800"
        >
          {destino.isError
            ? 'No se pudo cargar la reserva del aviso.'
            : 'No se pudo actualizar el resumen de hoy.'}{' '}
          <button
            type="button"
            className="underline"
            onClick={() => {
              void destino.refetch();
              void hoy.refetch();
            }}
          >
            Reintentar
          </button>
        </p>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(280px,3fr)]">
        <section className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <NavegadorDeFecha
            dia={dia}
            onCambiarDia={setDia}
            totalDeCitas={citas.length}
          />
          <nav
            aria-label="Filtrar por odontólogo"
            className="flex flex-wrap gap-2"
          >
            <button
              type="button"
              aria-pressed={doctor === 'todos'}
              onClick={() => setDoctor('todos')}
              className={`rounded-xl border px-4 py-3 text-sm font-medium ${doctor === 'todos' ? 'border-[#047857] bg-[#047857] text-white' : 'border-slate-200 text-slate-700'}`}
            >
              Todos · {citas.length}
            </button>
            {doctores.data?.items.map((d) => (
              <button
                type="button"
                key={d.id}
                aria-pressed={doctor === d.id}
                onClick={() => setDoctor(d.id)}
                className={`rounded-xl border px-4 py-3 text-left text-sm ${doctor === d.id ? 'border-[#047857] bg-emerald-50 text-[#065f46]' : 'border-slate-200 text-slate-700'}`}
              >
                <span className="block font-semibold">
                  {d.nombrePublico ?? `Profesional · ${d.numeroColegiatura}`} ·{' '}
                  {citas.filter((c) => c.doctorId === d.id).length}
                </span>
                <span className="mt-1 block">
                  {especialidadLegible(d.especialidad)}
                </span>
              </button>
            ))}
          </nav>
          <div className="flex flex-wrap gap-2" aria-label="Estado de citas">
            {[
              ['todas', 'Todas'],
              ['confirmadas', 'Confirmadas'],
              ['pendientes', 'Pendientes de pago'],
            ].map(([id, etiqueta]) => (
              <button
                type="button"
                key={id}
                aria-pressed={filtro === id}
                onClick={() => setFiltro(id)}
                className={`rounded-full px-3 py-2 text-sm ${filtro === id ? 'bg-emerald-100 font-semibold text-[#065f46]' : 'text-slate-600 hover:bg-slate-50'}`}
              >
                {etiqueta}
              </button>
            ))}
          </div>
          {agenda.isPending || doctores.isPending ? (
            <p role="status" className="py-10 text-center text-slate-600">
              Cargando agenda…
            </p>
          ) : agenda.isError || doctores.isError ? (
            <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">
              {mensajeParaUsuario(agenda.error ?? doctores.error)}
            </p>
          ) : !visibles.length ? (
            <div className="rounded-xl bg-slate-50 px-5 py-10 text-center">
              <p className="font-medium text-slate-800">
                No hay citas con estos filtros.
              </p>
              <p className="mt-2 text-sm text-slate-600">
                Elija otra fecha o registre una cita presencial.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {doctores.data?.items
                .filter((d) => visibles.some((c) => c.doctorId === d.id))
                .map((d) => (
                  <section
                    key={d.id}
                    aria-label={`Agenda de ${d.nombrePublico ?? d.numeroColegiatura}`}
                  >
                    <h2 className="mb-3 border-b border-emerald-100 pb-2 font-semibold text-[#065f46]">
                      {d.nombrePublico ??
                        `Profesional · ${d.numeroColegiatura}`}{' '}
                      <span className="font-normal text-slate-500">
                        · {especialidadLegible(d.especialidad)}
                      </span>
                    </h2>
                    <div className="space-y-3">
                      {visibles
                        .filter((c) => c.doctorId === d.id)
                        .sort((a, b) =>
                          a.fechaHoraInicio.localeCompare(b.fechaHoraInicio),
                        )
                        .map((c) => (
                          <CitaRecepcionCard
                            key={c.id}
                            cita={c}
                            resaltada={c.id === idAviso}
                            onAbrir={abrir}
                          />
                        ))}
                    </div>
                  </section>
                ))}
            </div>
          )}
        </section>
        <div
          id="pendientes-agenda"
          className="scroll-mt-24 lg:sticky lg:top-24"
        >
          <PendientesAtencion
            citas={pendientes.data ?? []}
            cargando={pendientes.isPending}
            error={pendientes.isError}
            onAbrir={abrir}
            onReintentar={() => void pendientes.refetch()}
          />
        </div>
      </div>
      {abierto && (
        <WalkInBookingDrawer
          dia={dia}
          doctores={doctores.data?.items ?? []}
          onCerrar={() => setAbierto(false)}
          onGuardada={guardada}
        />
      )}
      {seleccion && (
        <DetalleReservaModal
          key={`${seleccion.id}:${seleccion.accion}`}
          id={seleccion.id}
          accion={seleccion.accion}
          onCerrar={cerrarDetalle}
          onGuardada={guardada}
        />
      )}
      <AppointmentConfirmationModal
        open={ficha !== null}
        cita={ficha}
        onCerrar={() => setFicha(null)}
      />
    </div>
  );
}
