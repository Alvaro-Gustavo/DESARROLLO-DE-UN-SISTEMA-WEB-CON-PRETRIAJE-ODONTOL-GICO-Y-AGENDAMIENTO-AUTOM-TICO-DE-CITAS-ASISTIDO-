'use client';

import { CalendarClockIcon, WalletIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { AppointmentConfirmationModal } from '@/components/portal/AppointmentConfirmationModal';
import { Campanita } from '@/components/notificaciones/campanita';
import { Autotriaje } from '@/components/portal/autotriaje';
import { CompletarFicha } from '@/components/portal/completar-ficha';
import { CitasPaciente } from '@/components/portal/citas-paciente';
import { DatosPaciente } from '@/components/portal/datos-paciente';
import {
  NavegacionPaciente,
  InicioPaciente,
  enlacePaciente,
  VISTAS_PACIENTE,
  type VistaPaciente,
  type FiltroCitas,
} from '@/components/portal/navegacion-paciente';
import {
  leerPreseleccion,
  ReservarCita,
  type TriajeVinculable,
} from '@/components/portal/reservar-cita';
import {
  listarMisCitas,
  listarMisPresupuestos,
  obtenerMiFicha,
} from '@/lib/api/padron';
import { listarProfesionales, obtenerMiCita } from '@/lib/api/reservas';
import { ErrorDeApi, mensajeParaUsuario } from '@/lib/http/errores';
import { useMisReprogramaciones } from '@/lib/query/use-reprogramaciones';
import { cerrarSesion, obtenerPerfil } from '@/lib/sesion';
import type {
  CitaRespuesta,
  DoctorListadoRespuesta,
  MiSolicitudReprogramacion,
  PacienteRespuesta,
  PerfilRespuesta,
  PresupuestoRespuesta,
} from '@/types/api';

const ESTADOS_ACTIVOS: ReadonlySet<CitaRespuesta['estado']> = new Set([
  'RESERVADA',
  'AGENDADA',
  'CONFIRMADA',
  'CHECKIN',
  'EN_ATENCION',
]);

function PanelPaciente() {
  const router = useRouter();
  const parametros = useSearchParams();
  const [preseleccion] = useState(() => leerPreseleccion(parametros));
  const [versionReserva, setVersionReserva] = useState(0);
  const solicitada = parametros.get('vista');
  const vista: VistaPaciente =
    VISTAS_PACIENTE.find((v) => v.id === solicitada)?.id ??
    (preseleccion ? 'reservar' : 'inicio');
  const filtro: FiltroCitas =
    parametros.get('filtro') === 'pendientes'
      ? 'pendientes'
      : parametros.get('filtro') === 'historial'
        ? 'historial'
        : 'proximas';
  const [perfil, setPerfil] = useState<PerfilRespuesta | null>(null);
  const contenido = useRef<HTMLDivElement>(null);
  const vistaAnterior = useRef(vista);
  useEffect(() => {
    if (vistaAnterior.current === vista) return;
    vistaAnterior.current = vista;
    contenido.current?.focus({ preventScroll: true });
    contenido.current?.scrollIntoView({ behavior: 'auto', block: 'start' });
  }, [vista]);
  const [ficha, setFicha] = useState<PacienteRespuesta | null>(null);
  /*
    Estado propio para la ficha, separado del error de sesion. Un 404 aqui NO es
    un fallo: significa que recepcion todavia no dio de alta a esta persona, y
    tratarlo como error la mandaria al login por algo que no tiene que ver con
    su sesion.
  */
  const [fichaNoDisponible, setFichaNoDisponible] = useState<string | null>(
    null,
  );
  /*
    Paciente SIN ficha: la cuenta existe (entro con Google) pero falta la ficha,
    que exige una fecha de nacimiento que Google no da. Se le pide aqui; al
    guardarla, `recarga` vuelve a pedir todo el portal.
  */
  const [faltaFicha, setFaltaFicha] = useState(false);
  const [recarga, setRecarga] = useState(0);
  const [citas, setCitas] = useState<readonly CitaRespuesta[]>([]);
  const [confirmacionId, setConfirmacionId] = useState<string | null>(null);
  const confirmacion = useQuery({
    queryKey: ['portal', 'ficha-confirmacion', confirmacionId],
    queryFn: ({ signal }) => obtenerMiCita(confirmacionId as string, signal),
    enabled: confirmacionId !== null,
    staleTime: 0,
    retry: false,
  });
  const actualizarCitas = useCallback(() => {
    listarMisCitas()
      .then((pagina) => setCitas(pagina.items))
      .catch(() => undefined);
  }, []);
  const [presupuestos, setPresupuestos] = useState<
    readonly PresupuestoRespuesta[]
  >([]);
  const [error, setError] = useState<string | null>(null);
  /*
    Especialidad por doctorId, para poder decir DE QUIEN es cada cita.

    Hasta el cierre de la fase 4 esto era imposible —`GET /doctores` estaba vedado
    al rol PACIENTE— y la pantalla se disculpaba remitiendo a recepcion. Ya no hace
    falta: el listado se abrio precisamente para que el paciente pueda elegir
    profesional al reservar, y el mismo dato sirve para etiquetar lo que ya tiene.
  */
  const [especialidades, setEspecialidades] = useState<
    ReadonlyMap<string, string>
  >(new Map());
  /*
    SOLICITUDES DE CAMBIO DE HORARIO CON SU ESTADO REAL (RF-11).

    Hasta 2026-10-12 esto era memoria de pestana —el backend no publicaba ningun
    `GET` de solicitudes para el PACIENTE— y se perdia al recargar. Ahora
    `GET /reprogramaciones/mias` devuelve las suyas con su desenlace, y cada
    cita muestra la mas reciente: pendiente, aprobada o rechazada con motivo.

    La lista llega ordenada de mas reciente a mas antigua, asi que la primera
    que se encuentra para cada cita es la vigente.
  */
  const misSolicitudes = useMisReprogramaciones();
  const solicitudPorCita = useMemo(() => {
    const porCita = new Map<string, MiSolicitudReprogramacion>();
    for (const solicitud of misSolicitudes.data ?? []) {
      if (!porCita.has(solicitud.citaId)) {
        porCita.set(solicitud.citaId, solicitud);
      }
    }
    return porCita;
  }, [misSolicitudes.data]);
  /*
    EL PRETRIAJE RECIEN HECHO, a la espera de una reserva. Vive en la pagina
    porque es el unico ancestro comun de `Autotriaje` y `ReservarCita`. Es memoria
    de esta visita, igual que la sesion de triaje: el portal no puede volver a
    pedirla (`GET /triaje/:id` esta cerrado al paciente).
  */
  const [triajeVinculable, setTriajeVinculable] =
    useState<TriajeVinculable | null>(null);

  useEffect(() => {
    const control = new AbortController();

    let rol: string | null = null;

    obtenerPerfil(control.signal)
      .then((identidad) => {
        rol = identidad.rol;
        setPerfil(identidad);
        return obtenerMiFicha(control.signal);
      })
      .then(async (propia) => {
        setFicha(propia);
        setFaltaFicha(false);

        /*
          Citas y presupuestos se piden DESPUES de la ficha y en paralelo entre
          si. `allSettled` y no `all`: si una de las dos fallara, la otra debe
          seguir mostrandose — son secciones independientes y una caida parcial
          no deberia vaciar el portal entero.
        */
        const [resCitas, resPresupuestos, resDoctores] =
          await Promise.allSettled([
            listarMisCitas(control.signal),
            listarMisPresupuestos(control.signal),
            listarProfesionales(control.signal),
          ]);

        if (resCitas.status === 'fulfilled') {
          setCitas(resCitas.value.items);
        }
        if (resPresupuestos.status === 'fulfilled') {
          setPresupuestos(resPresupuestos.value.items);
        }
        /*
          Si el cuadro de profesionales falla, las citas se siguen mostrando SIN
          especialidad. `allSettled` ya garantiza que una caida no vacie las otras
          secciones; esto garantiza ademas que no vacie la suya propia.
        */
        if (resDoctores.status === 'fulfilled') {
          setEspecialidades(
            new Map(
              resDoctores.value.items.map((d: DoctorListadoRespuesta) => [
                d.id,
                d.especialidad.replaceAll('_', ' '),
              ]),
            ),
          );
        }
      })
      .catch((causa: unknown) => {
        if (control.signal.aborted) {
          return;
        }

        /*
          Solo un fallo de SESION manda al login. Un 404 de la ficha se muestra
          en su sitio: la sesion es perfectamente valida, lo que falta es el alta.
          Encadenar ambas llamadas en un `catch` unico obligaba a distinguirlas
          aqui, y esta es la distincion que importa.
        */
        if (causa instanceof ErrorDeApi && causa.status === 404) {
          if (rol === 'PACIENTE') {
            setFaltaFicha(true);
            return;
          }
          setFichaNoDisponible(
            'Su ficha todavia no esta registrada. Recepcion la crea en su primera visita.',
          );
          return;
        }

        router.replace('/login');
        setError(mensajeParaUsuario(causa));
      });

    return () => control.abort();
  }, [router, recarga]);

  // ESTADO DE CARGA.
  if (perfil === null && error === null) {
    return (
      <output
        aria-live="polite"
        className="flex min-h-dvh items-center justify-center bg-white text-gray-600"
      >
        Cargando su sesion...
      </output>
    );
  }

  // ESTADO DE ERROR DE SESION. Se muestra mientras la redireccion ocurre.
  if (perfil === null) {
    return (
      <p
        role="alert"
        className="flex min-h-dvh items-center justify-center bg-white px-4 text-red-700"
      >
        {error}
      </p>
    );
  }

  return (
    <div className="min-h-dvh bg-linear-to-b from-emerald-50/60 to-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-4 py-3 sm:px-6">
        <span className="font-semibold text-emerald-800">Duo Dent</span>
        <div className="flex flex-wrap items-center gap-2 sm:gap-4">
          {perfil.rol === 'PACIENTE' && (
            <Campanita
              onAbrirConfirmacion={setConfirmacionId}
              onPagoVerificado={actualizarCitas}
            />
          )}
          <Link
            href="/inicio"
            className="rounded-md px-3 py-1 text-sm text-gray-800 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            Página principal
          </Link>

          <Link
            href="/seguridad"
            className="rounded-md px-3 py-1 text-sm text-gray-800 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            Seguridad
          </Link>
          <button
            type="button"
            onClick={() => {
              void cerrarSesion().finally(() => router.replace('/login'));
            }}
            className="rounded-md border border-gray-400 px-3 py-1 text-sm text-gray-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            Cerrar sesion
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
        <section className="rounded-2xl bg-linear-to-r from-emerald-800 to-teal-700 p-6 text-white shadow-lg shadow-emerald-900/10 sm:p-8">
          <p className="text-sm font-medium text-emerald-50">Su portal</p>
          <h1 className="mt-1 text-2xl font-bold sm:text-3xl">
            {ficha === null ? 'Bienvenido' : `Hola, ${ficha.nombreCompleto}`}
          </h1>

          {ficha !== null && (
            <div className="mt-5 flex flex-wrap gap-3">
              <Link
                href={enlacePaciente('citas', 'proximas')}
                scroll={false}
                className="flex items-center gap-2 rounded-xl bg-white/15 px-4 py-3 transition hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <CalendarClockIcon aria-hidden="true" className="size-4" />
                <span className="text-sm text-emerald-50">Citas activas</span>
                <span className="text-lg font-semibold tabular-nums">
                  {citas.filter((c) => ESTADOS_ACTIVOS.has(c.estado)).length}
                </span>
              </Link>
              <Link
                href={enlacePaciente('citas', 'pendientes')}
                scroll={false}
                className="flex items-center gap-2 rounded-xl bg-white/15 px-4 py-3 transition hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <WalletIcon aria-hidden="true" className="size-4" />
                <span className="text-sm text-emerald-50">
                  Pendientes de pago
                </span>
                <span className="text-lg font-semibold tabular-nums">
                  {citas.filter((c) => c.estado === 'RESERVADA').length}
                </span>
              </Link>
            </div>
          )}
        </section>

        <NavegacionPaciente vista={vista} />
        {faltaFicha && (
          <CompletarFicha onCompletada={() => setRecarga((n) => n + 1)} />
        )}
        {fichaNoDisponible && (
          <p
            role="status"
            className="rounded-xl bg-slate-50 p-4 text-slate-700"
          >
            {fichaNoDisponible}
          </p>
        )}
        {ficha !== null && (
          <div
            ref={contenido}
            tabIndex={-1}
            role="region"
            aria-label={`Sección ${VISTAS_PACIENTE.find((item) => item.id === vista)?.etiqueta}`}
            className="scroll-mt-5 outline-none"
          >
            {vista === 'inicio' && <InicioPaciente />}
            {/* Mounted views retain drafts when the patient changes sections. */}
            <section
              id="reservar-cita"
              aria-label="Reservar una cita"
              hidden={vista !== 'reservar'}
            >
              <ReservarCita
                key={versionReserva}
                triaje={triajeVinculable}
                preseleccion={versionReserva === 0 ? preseleccion : null}
                onSoltarTriaje={() => setTriajeVinculable(null)}
                onVerCitas={() =>
                  router.push(enlacePaciente('citas', 'pendientes'), {
                    scroll: false,
                  })
                }
                onVolverInicio={() =>
                  router.push(enlacePaciente('inicio'), { scroll: false })
                }
                onReservada={() => {
                  listarMisCitas()
                    .then((pagina) => setCitas(pagina.items))
                    .catch(() => undefined);
                }}
              />
            </section>
            <section
              aria-label="Orientar una molestia"
              hidden={vista !== 'orientar'}
            >
              <Autotriaje
                onReservar={(sesion) => {
                  setTriajeVinculable({
                    id: sesion.id,
                    especialidad: sesion.especialidadSugerida.replaceAll(
                      '_',
                      ' ',
                    ),
                  });
                  setVersionReserva((actual) => actual + 1);
                  router.push(enlacePaciente('reservar'), { scroll: false });
                }}
              />
            </section>
            {vista === 'citas' && (
              <CitasPaciente
                key={filtro}
                filtro={filtro}
                citas={citas}
                especialidades={especialidades}
                solicitudPorCita={solicitudPorCita}
                onVerConfirmacion={setConfirmacionId}
              />
            )}
            {vista === 'datos' && (
              <DatosPaciente ficha={ficha} presupuestos={presupuestos} />
            )}
          </div>
        )}
      </main>
      <AppointmentConfirmationModal
        open={confirmacionId !== null}
        cita={confirmacion.data ?? null}
        cargando={confirmacion.isPending || confirmacion.isFetching}
        error={
          confirmacion.isError ? mensajeParaUsuario(confirmacion.error) : null
        }
        onCerrar={() => setConfirmacionId(null)}
        onReintentar={() => {
          void confirmacion.refetch();
        }}
      />
    </div>
  );
}

export default function PaginaPortalPaciente() {
  return (
    <Suspense
      fallback={
        <p role="status" className="p-8 text-slate-600">
          Cargando su portal...
        </p>
      }
    >
      <PanelPaciente />
    </Suspense>
  );
}
