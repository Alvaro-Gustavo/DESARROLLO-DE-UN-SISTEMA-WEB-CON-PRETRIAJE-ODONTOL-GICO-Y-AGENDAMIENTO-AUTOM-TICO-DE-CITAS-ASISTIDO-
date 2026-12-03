'use client';

import { ImageIcon, InfoIcon, LinkIcon, XIcon } from 'lucide-react';
import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';

import { DetalleDeTratamiento } from './detalle-de-tratamiento';
import { TarjetaDePago } from './tarjeta-de-pago';

import { AvisoDeReserva } from './aviso-de-reserva';
import { ProgresoReserva } from './progreso-reserva';
import { Button } from '@/components/ui/button';
import { formatearDuracion, formatearImporte } from '@/lib/formato';
import {
  useHuecosDelDia,
  useProfesionales,
  useReservarCita,
  useTratamientosDe,
} from '@/lib/query/use-reservas';
import {
  MOTIVO_EN_PALABRAS,
  PORCENTAJE_DE_ADELANTO,
  adelantoDe,
  fechasOfrecidas,
  finDeLaReserva,
} from '@/lib/validacion/reserva';
import type {
  CitaRespuesta,
  DoctorListadoRespuesta,
  TipoTratamientoRespuesta,
} from '@/types/api';

/** Asistente de reserva. Conserva los contratos y reglas de adelanto y disponibilidad. */

/** Dias que se ofrecen para buscar hueco. Dos semanas cubre la decision normal. */
const DIAS_OFRECIDOS = 14;

/** Cuantos dias se pintan como atajo antes de pasar al selector completo. */
const ATAJOS_DE_DIA = 7;

function etiquetaDeFecha(fecha: string): string {
  const dia = new Date(`${fecha}T00:00:00`);

  return dia.toLocaleDateString('es-BO', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  });
}

/** El pretriaje recien hecho que se adjuntara a la reserva, si el paciente lo quiere. */
export interface TriajeVinculable {
  readonly id: string;
  /** Ya legible: «Endodoncia». */
  readonly especialidad: string;
}

/** Lo que se reservo, para el paso de pago. */
interface Reservada {
  readonly adelanto: string;
  readonly precioBase: string;
  readonly tratamiento: string;
  readonly cita: CitaRespuesta;
}

interface Props {
  readonly triaje?: TriajeVinculable | null;
  /** El paciente decide no adjuntarlo, o ya se uso en una reserva. */
  readonly onSoltarTriaje?: () => void;
  /**
   * La reserva se guardo. La pagina del portal no lee sus citas con React Query,
   * asi que invalidar la cache no la refresca: necesita que se lo digan.
   */
  readonly onReservada?: () => void;
  readonly onVerCitas?: () => void;
  readonly onVolverInicio?: () => void;
  /**
   * Profesional y tratamiento llegados por enlace (`?profesionalId=&tratamientoId=`)
   * desde el directorio «Nuestro equipo». Preseleccionan los pasos 1 y 2.
   */
  readonly preseleccion?: Preseleccion | null;
}

/** Lo que trae un enlace profundo de reserva. Ver `leerPreseleccion`. */
export interface Preseleccion {
  readonly profesionalId: string;
  readonly tratamientoId: string;
}

const PATRON_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/**
 * Lee la preseleccion de los parametros de la URL, o `null`.
 *
 * SE EXIGEN LOS DOS Y CON FORMATO UUID. Un parametro manipulado no llega a una
 * peticion: sin preseleccion valida, la reserva empieza en el paso 1 como
 * siempre. Que el par exista DE VERDAD —y que el tratamiento sea de ese
 * profesional y siga en oferta— lo decide el catalogo que devuelve el backend.
 */
export function leerPreseleccion(
  parametros: Pick<URLSearchParams, 'get'>,
): Preseleccion | null {
  const profesionalId = parametros.get('profesionalId')?.trim() ?? '';
  const tratamientoId = parametros.get('tratamientoId')?.trim() ?? '';

  return PATRON_UUID.test(profesionalId) && PATRON_UUID.test(tratamientoId)
    ? { profesionalId, tratamientoId }
    : null;
}

export function ReservarCita({
  triaje = null,
  onSoltarTriaje,
  onReservada,
  onVerCitas,
  onVolverInicio,
  preseleccion = null,
}: Props) {
  /*
    ENLACE PROFUNDO: el profesional del enlace es el estado INICIAL del paso 1, y
    el tratamiento queda «pendiente» hasta que llega el catalogo de ese
    profesional. Se DERIVA —no se copia con un efecto— cual es el tratamiento
    efectivo: el que el paciente eligio a mano o, si aun no eligio, el del enlace
    si aparece en el catalogo ofertable. Asi no hay `setState` dentro de un
    `useEffect`, y un enlace a un tratamiento retirado simplemente no preselecciona.
  */
  const [doctorId, setDoctorId] = useState<string | undefined>(
    preseleccion?.profesionalId,
  );
  const [tratamientoPendiente, setTratamientoPendiente] = useState<
    string | undefined
  >(preseleccion?.tratamientoId);
  const [tratamientoElegido, setTratamiento] = useState<
    TipoTratamientoRespuesta | undefined
  >(undefined);
  const [pasoElegido, setPaso] = useState<number | null>(null);
  const [hora, setHora] = useState<string | undefined>();
  const [fecha, setFecha] = useState<string | undefined>(undefined);
  /** El tratamiento cuyo «Ver detalles» esta abierto, o null. */
  const [detalle, setDetalle] = useState<TipoTratamientoRespuesta | null>(null);
  const [reservada, setReservada] = useState<Reservada | null>(null);

  /*
    LAS FECHAS SE CALCULAN UNA VEZ, al montar, y no en cada render.

    `fechasOfrecidas` llama a `new Date()`: recalcularla en cada render daria
    arrays distintos y, con ellos, claves de React distintas para los mismos
    botones. El estado inicial perezoso lo resuelve sin un `useEffect`.
  */
  const [fechas] = useState(() => fechasOfrecidas(DIAS_OFRECIDOS));

  const profesionales = useProfesionales();
  const tratamientos = useTratamientosDe(doctorId);

  const tratamiento =
    tratamientoElegido ??
    (tratamientoPendiente === undefined
      ? undefined
      : tratamientos.data?.items.find((t) => t.id === tratamientoPendiente));

  /*
    El enlace no se pudo aplicar: el profesional no esta en el cuadro, o el
    tratamiento ya no se oferta. Se dice, y la reserva sigue desde donde quedo.
  */
  const enlaceNoAplicable =
    preseleccion !== null &&
    tratamientoElegido === undefined &&
    tratamientoPendiente !== undefined &&
    ((profesionales.data !== undefined &&
      !profesionales.data.items.some(
        (d) => d.id === preseleccion.profesionalId,
      )) ||
      (tratamientos.data !== undefined && tratamiento === undefined) ||
      tratamientos.isError);

  const huecos = useHuecosDelDia(doctorId, fecha, tratamiento?.duracionMinutos);
  const reservar = useReservarCita();

  /*
    CAMBIAR DE PROFESIONAL DESCARTA LO ELEGIDO DESPUES.

    Un tratamiento pertenece al catalogo de un doctor concreto; conservarlo al
    cambiar de profesional dejaria la pantalla pidiendo huecos de un doctor para un
    tratamiento que no ofrece, y el backend acabaria rechazando la reserva con un
    404 de clave foranea que el paciente no puede interpretar.
  */
  function elegirProfesional(id: string): void {
    if (id !== doctorId) {
      setDoctorId(id);
      setTratamiento(undefined);
      setTratamientoPendiente(undefined);
      setFecha(undefined);
      setHora(undefined);
    }
    reservar.reset();
    setPaso(2);
  }

  function elegirTratamiento(elegido: TipoTratamientoRespuesta): void {
    setTratamiento(elegido);
    setTratamientoPendiente(undefined);
    if (tratamiento?.id !== elegido.id) setHora(undefined);
    setDetalle(null);
    reservar.reset();
    setPaso(3);
    // La fecha SI se conserva: es independiente del tratamiento. Solo cambia la
    // rejilla, porque la duracion decide que inicios caben.
  }

  function reservarHueco(inicioUtc: string): void {
    if (
      reservar.isPending ||
      doctorId === undefined ||
      tratamiento === undefined ||
      !dia?.huecos.some((h) => h.inicioUtc === inicioUtc)
    ) {
      return;
    }

    const elegido = tratamiento;

    reservar.mutate(
      {
        doctorId,
        tipoTratamientoId: tratamiento.id,
        /*
          EL PRETRIAJE VIAJA SOLO SI EL PACIENTE NO LO SOLTO. El backend comprueba
          que la sesion sea suya; aqui solo se decide si se adjunta. Lo que se
          adjunta es la orientacion del clasificador, no el texto que escribio:
          ese no se guarda en ningun sitio.
        */
        ...(triaje !== null ? { triajeSesionId: triaje.id } : {}),
        fechaHoraInicio: inicioUtc,
        /*
          EL FIN LO CALCULA EL CLIENTE porque el backend no lo deriva: lo acepta
          tal cual. Se usa `finDeLaReserva` —probada— y no una suma escrita aqui,
          para que exista un unico sitio donde ese calculo pueda estar mal.
        */
        fechaHoraFin: finDeLaReserva(inicioUtc, tratamiento.duracionMinutos),
      },
      {
        onSuccess: (cita) => {
          /*
            TRAS RESERVAR SE PASA AL PAGO, no de vuelta a la fecha. La reserva
            sin pagar caduca (RN-05): lo siguiente que el paciente tiene que ver
            es cuanto pagar y como, no otra vez la rejilla. Profesional y
            tratamiento se muestran en el comprobante del adelanto.
          */
          setFecha(undefined);
          setPaso(4);
          setHora(undefined);
          setReservada({
            cita,
            adelanto: adelantoDe(elegido.precioBase) ?? elegido.precioBase,
            precioBase: elegido.precioBase,
            tratamiento: elegido.nombre,
          });
          // Una orientacion acompana a UNA cita; la siguiente reserva va sin ella.
          onSoltarTriaje?.();
          onReservada?.();
        },
        onError: () => {
          setHora(undefined);
          void huecos.refetch();
        },
      },
    );
  }

  const adelanto =
    tratamiento === undefined ? null : adelantoDe(tratamiento.precioBase);

  const dia = huecos.data?.dias[0];

  const preseleccionResuelta =
    preseleccion !== null &&
    tratamientoElegido === undefined &&
    tratamiento?.id === preseleccion.tratamientoId &&
    profesionales.data?.items.some(
      (d) => d.id === preseleccion.profesionalId,
    ) === true;
  const paso =
    reservada !== null ? 4 : (pasoElegido ?? (preseleccionResuelta ? 3 : 1));
  const encabezado = useRef<HTMLHeadingElement>(null);
  const primerPaso = useRef(true);
  useEffect(() => {
    if (primerPaso.current) {
      primerPaso.current = false;
      return;
    }
    encabezado.current?.focus({ preventScroll: true });
    encabezado.current?.scrollIntoView({
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        ? 'auto'
        : 'smooth',
      block: 'start',
    });
  }, [paso]);

  function elegirFecha(nueva: string | undefined) {
    setFecha(nueva);
    setHora(undefined);
    reservar.reset();
  }

  function nuevaReserva() {
    setReservada(null);
    setDoctorId(undefined);
    setTratamiento(undefined);
    setTratamientoPendiente(undefined);
    setFecha(undefined);
    setHora(undefined);
    reservar.reset();
    setPaso(1);
  }

  const normalizar = (valor: string) =>
    valor
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replaceAll('_', ' ')
      .trim()
      .toUpperCase();
  const recomendados =
    profesionales.data?.items.filter(
      (d) =>
        triaje !== null &&
        normalizar(d.especialidad) === normalizar(triaje.especialidad),
    ) ?? [];
  const listaProfesionales = [...(profesionales.data?.items ?? [])].sort(
    (a, b) =>
      Number(recomendados.some((d) => d.id === b.id)) -
      Number(recomendados.some((d) => d.id === a.id)),
  );
  const profesional = profesionales.data?.items.find((d) => d.id === doctorId);
  const horarioVigente =
    hora !== undefined &&
    dia?.huecos.some((h) => h.inicioUtc === hora) === true;

  return (
    <div className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm sm:p-6">
      <header className="mb-6">
        <h2 className="text-xl font-semibold text-slate-900">
          Reservar una cita
        </h2>
        <p className="mt-2 text-slate-600">
          Elija profesional, tratamiento y horario. Su cita se asegura cuando
          recepción confirme el adelanto del {PORCENTAJE_DE_ADELANTO}%.
        </p>
      </header>
      <ProgresoReserva paso={paso} />
      {triaje !== null && reservada === null && (
        <div
          role="status"
          className="mb-5 flex flex-col items-start justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50 p-4 text-teal-900 sm:flex-row"
        >
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 font-semibold">
              <LinkIcon aria-hidden="true" className="size-4 shrink-0" />
              Orientación adjunta: {triaje.especialidad}
            </p>
            <p className="mt-1 text-sm">
              Se adjuntará a esta reserva para el odontólogo que le atienda.
              Recepción no la ve.
            </p>
            <p className="mt-2 break-all text-sm">
              Referencia: <code>{triaje.id}</code>
            </p>
          </div>
          <button
            type="button"
            onClick={onSoltarTriaje}
            disabled={reservar.isPending}
            className="flex items-center gap-1 rounded-lg px-2 py-1 text-sm font-medium hover:bg-teal-100 focus-visible:outline-2 focus-visible:outline-teal-700 disabled:opacity-50"
          >
            <XIcon aria-hidden="true" className="size-4" />
            Quitar orientación
          </button>
        </div>
      )}
      {preseleccionResuelta && reservada === null && (
        <p
          role="status"
          className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900"
        >
          Profesional y tratamiento elegidos desde «Nuestro equipo». Solo falta
          el dia y la hora.
        </p>
      )}
      {enlaceNoAplicable && reservada === null && (
        <p
          role="status"
          className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900"
        >
          El enlace apuntaba a un profesional o tratamiento que ya no esta
          disponible. Elija uno de la lista.
        </p>
      )}
      <div
        key={paso}
        className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-2 motion-safe:duration-200"
      >
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <h3
            ref={encabezado}
            tabIndex={-1}
            className="scroll-mt-5 text-lg font-semibold text-slate-900 outline-none"
          >
            {paso}.{' '}
            {
              [
                'Profesional',
                'Tratamiento',
                'Fecha y hora',
                'Confirmación y pago',
              ][paso - 1]
            }
          </h3>
          <Button
            type="button"
            variant="outline"
            disabled={reservar.isPending}
            onClick={() => {
              if (paso === 4) {
                onVerCitas?.();
                return;
              }
              if (paso === 1) {
                onVolverInicio?.();
                return;
              }
              setPaso(paso - 1);
            }}
          >
            {paso === 1
              ? 'Atrás al inicio'
              : paso === 4
                ? 'Atrás a mis citas'
                : 'Atrás'}
          </Button>
        </div>
        {paso === 1 && (
          <>
            {triaje !== null && (
              <p className="mb-4 text-sm text-teal-800">
                {recomendados.length > 0
                  ? 'Destacamos los profesionales de la especialidad sugerida. Puede elegir cualquiera.'
                  : 'No hay profesionales de la especialidad sugerida en el listado. Puede elegir otro o consultar en recepción.'}
              </p>
            )}
            {profesionales.isPending ? (
              <p role="status">Cargando profesionales...</p>
            ) : profesionales.isError ? (
              <div role="alert">
                <p>No se pudo cargar el cuadro de profesionales.</p>
                <Button
                  variant="outline"
                  onClick={() => void profesionales.refetch()}
                >
                  Reintentar
                </Button>
              </div>
            ) : listaProfesionales.length === 0 ? (
              <p>No hay profesionales registrados todavía.</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {listaProfesionales.map((doctor: DoctorListadoRespuesta) => {
                  const recomendado = recomendados.some(
                    (d) => d.id === doctor.id,
                  );
                  return (
                    <li key={doctor.id}>
                      <button
                        type="button"
                        aria-pressed={doctorId === doctor.id}
                        onClick={() => elegirProfesional(doctor.id)}
                        className={`flex min-h-28 w-full flex-col items-start justify-center rounded-xl border p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 ${recomendado ? 'border-teal-400 bg-teal-50 hover:bg-teal-100' : 'border-slate-200 hover:border-emerald-500 hover:bg-emerald-50'}`}
                      >
                        {recomendado && (
                          <span className="mb-2 text-sm font-semibold text-teal-800">
                            Especialidad sugerida
                          </span>
                        )}
                        <span className="font-semibold text-slate-900">
                          {doctor.nombrePublico ??
                            doctor.especialidad.replaceAll('_', ' ')}
                        </span>
                        <span className="mt-1 text-sm text-slate-600">
                          {doctor.nombrePublico !== null &&
                            `${doctor.especialidad.replaceAll('_', ' ')} · `}
                          Col. {doctor.numeroColegiatura}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
        {paso === 2 && (
          <>
            <p className="mb-4 text-sm text-slate-600">
              Profesional:{' '}
              {profesional?.nombrePublico ??
                profesional?.especialidad.replaceAll('_', ' ') ??
                'Seleccionado'}
            </p>
            {tratamientos.isPending ? (
              <p className="text-sm text-gray-600">Cargando tratamientos...</p>
            ) : tratamientos.isError ? (
              <p role="alert" className="text-sm text-red-700">
                No se pudo cargar el catalogo de este profesional.
              </p>
            ) : tratamientos.data.items.length === 0 ? (
              <p className="text-sm text-gray-600">
                Este profesional todavia no publico tratamientos. Elija otro o
                llame a la clinica.
              </p>
            ) : (
              <>
                <ul className="grid gap-3 sm:grid-cols-2">
                  {tratamientos.data.items.map((t) => {
                    const elegido = tratamiento?.id === t.id;
                    const suAdelanto = adelantoDe(t.precioBase);

                    return (
                      <li
                        key={t.id}
                        className={`flex flex-col overflow-hidden rounded-lg border ${
                          elegido
                            ? 'border-emerald-700 ring-1 ring-emerald-700'
                            : 'border-gray-300'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setDetalle(t)}
                          aria-label={`Ver detalles de ${t.nombre}`}
                          className="relative block aspect-[16/9] w-full bg-linear-to-br from-emerald-50 to-teal-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-700"
                        >
                          {t.imagenUrl !== null ? (
                            <Image
                              src={t.imagenUrl}
                              alt=""
                              fill
                              unoptimized
                              sizes="(min-width: 640px) 320px, 100vw"
                              className="object-cover transition hover:opacity-90"
                            />
                          ) : (
                            <ImageIcon
                              aria-hidden="true"
                              className="absolute inset-0 m-auto size-8 text-emerald-300"
                            />
                          )}
                        </button>

                        <button
                          type="button"
                          aria-pressed={elegido}
                          onClick={() => elegirTratamiento(t)}
                          className={`grow p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-700 ${
                            elegido ? 'bg-gray-50' : 'hover:bg-gray-50'
                          }`}
                        >
                          <span className="block text-sm font-medium text-gray-900">
                            {t.nombre}
                          </span>
                          <span className="mt-1 block text-sm text-gray-600">
                            {formatearDuracion(t.duracionMinutos)} ·{' '}
                            {formatearImporte(t.precioBase)}
                          </span>

                          {suAdelanto !== null && (
                            <span className="mt-1 block text-sm font-medium text-gray-800">
                              Adelanto {PORCENTAJE_DE_ADELANTO}%:{' '}
                              {formatearImporte(suAdelanto)}
                            </span>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => setDetalle(t)}
                          className="flex items-center gap-1.5 border-t border-gray-200 px-3 py-2 text-left text-sm font-medium text-emerald-800 hover:bg-emerald-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-700"
                        >
                          <InfoIcon aria-hidden="true" className="size-3.5" />
                          Ver detalles
                        </button>
                      </li>
                    );
                  })}
                </ul>

                <DetalleDeTratamiento
                  tratamiento={detalle}
                  elegido={detalle !== null && tratamiento?.id === detalle.id}
                  onCerrar={() => setDetalle(null)}
                  onSeleccionar={elegirTratamiento}
                />
              </>
            )}
          </>
        )}
        {paso === 3 && tratamiento !== undefined && (
          <>
            <h4 className="mb-3 font-medium text-slate-800">Elija un día</h4>
            <ul className="flex flex-wrap gap-2">
              {fechas.slice(0, ATAJOS_DE_DIA).map((f) => (
                <li key={f}>
                  <Button
                    type="button"
                    variant={fecha === f ? 'default' : 'outline'}
                    className={
                      fecha === f
                        ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                        : ''
                    }
                    aria-pressed={fecha === f}
                    onClick={() => elegirFecha(f)}
                  >
                    {etiquetaDeFecha(f)}
                  </Button>
                </li>
              ))}
            </ul>

            <label className="mt-3 block text-sm text-gray-600">
              O elija otro dia
              <select
                value={fecha ?? ''}
                onChange={(evento) =>
                  elegirFecha(evento.target.value || undefined)
                }
                className="mt-1 block w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 sm:w-64"
              >
                <option value="">Seleccione...</option>
                {fechas.map((f) => (
                  <option key={f} value={f}>
                    {etiquetaDeFecha(f)}
                  </option>
                ))}
              </select>
            </label>
            <h4 className="mb-3 mt-6 font-medium text-slate-800">
              Horarios disponibles
            </h4>
            {fecha === undefined ? (
              <p className="text-slate-600">
                Seleccione un día para consultar sus horarios.
              </p>
            ) : huecos.isPending ? (
              <p role="status">Buscando horarios...</p>
            ) : huecos.isError ? (
              <div role="alert">
                <p>No se pudo consultar la disponibilidad.</p>
                <Button variant="outline" onClick={() => void huecos.refetch()}>
                  Reintentar
                </Button>
              </div>
            ) : !dia?.huecos.length ? (
              <p className="rounded-xl bg-slate-50 p-4 text-slate-700">
                {dia?.motivoSinHuecos
                  ? (MOTIVO_EN_PALABRAS[dia.motivoSinHuecos] ??
                    'No hay horarios disponibles este día.')
                  : 'No hay horarios disponibles este día.'}
              </p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {dia.huecos.map((hueco) => (
                  <li key={hueco.inicioUtc}>
                    <Button
                      type="button"
                      aria-pressed={hora === hueco.inicioUtc}
                      variant={hora === hueco.inicioUtc ? 'default' : 'outline'}
                      className={
                        hora === hueco.inicioUtc
                          ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                          : ''
                      }
                      disabled={reservar.isPending}
                      onClick={() => {
                        setHora(hueco.inicioUtc);
                        reservar.reset();
                      }}
                    >
                      {hueco.inicio}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="sticky bottom-3 mt-6 rounded-xl border border-emerald-200 bg-white p-4 shadow-lg shadow-emerald-900/10">
              <p className="font-semibold text-slate-900">
                {tratamiento.nombre}
              </p>
              <p className="mt-1 text-sm text-slate-600">
                {profesional?.nombrePublico ??
                  profesional?.especialidad.replaceAll('_', ' ')}{' '}
                · {formatearDuracion(tratamiento.duracionMinutos)}
              </p>
              <p className="mt-1 text-sm text-slate-700">
                {fecha ? etiquetaDeFecha(fecha) : 'Día por elegir'} ·{' '}
                {hora
                  ? new Date(hora).toLocaleTimeString('es-BO', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : 'Hora por elegir'}
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-slate-700">
                  Total: {formatearImporte(tratamiento.precioBase)}
                  <strong className="mt-1 block text-base text-emerald-800">
                    Adelanto {PORCENTAJE_DE_ADELANTO}%:{' '}
                    {formatearImporte(adelanto ?? tratamiento.precioBase)}
                  </strong>
                </p>
                <Button
                  type="button"
                  className="bg-emerald-700 text-white hover:bg-emerald-800"
                  disabled={
                    !horarioVigente || reservar.isPending || huecos.isFetching
                  }
                  onClick={() => hora && reservarHueco(hora)}
                >
                  {reservar.isPending ? 'Reservando…' : 'Confirmar horario'}
                </Button>
              </div>
              {reservar.isError && (
                <p role="alert" className="mt-3 text-sm text-red-700">
                  No se pudo reservar. El horario pudo ocuparse; revise la
                  disponibilidad y vuelva a elegir.
                </p>
              )}
            </div>
          </>
        )}
        {paso === 4 && reservada !== null && (
          <>
            <div className="mb-4 rounded-xl bg-amber-50 p-4 text-amber-950">
              <p className="font-semibold">
                Franja reservada. Falta confirmar el pago.
              </p>
              <p className="mt-1 text-sm">
                Pague el adelanto por QR y avise a recepción desde «Mis citas».
                Recepción verificará el pago.
              </p>
              <AvisoDeReserva cita={reservada.cita} />
            </div>
            <TarjetaDePago
              adelanto={reservada.adelanto}
              precioBase={reservada.precioBase}
              tratamiento={reservada.tratamiento}
            />
            <div className="mt-5 flex flex-wrap gap-3">
              <Button
                type="button"
                className="bg-emerald-700 text-white hover:bg-emerald-800"
                onClick={onVerCitas}
              >
                Ver mis citas
              </Button>
              <Button type="button" variant="outline" onClick={nuevaReserva}>
                Hacer otra reserva
              </Button>
            </div>
          </>
        )}
      </div>
      <p className="mt-6 border-t border-slate-100 pt-4 text-sm text-slate-600">
        La reserva se mantiene hasta 24 h, o hasta 2 h antes de la cita.
      </p>
    </div>
  );
}
