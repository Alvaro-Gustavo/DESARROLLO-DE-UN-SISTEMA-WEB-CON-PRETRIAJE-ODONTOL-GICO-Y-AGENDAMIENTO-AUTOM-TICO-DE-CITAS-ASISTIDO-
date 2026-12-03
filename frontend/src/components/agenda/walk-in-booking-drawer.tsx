'use client';
import { useId, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { BuscadorDePaciente } from './buscador-de-paciente';
import { useCatalogoOfertable } from '@/lib/query/use-agenda';
import { useHuecosRecepcion } from '@/lib/query/use-recepcion-presencial';
import {
  agendarPresencial,
  especialidadLegible,
} from '@/lib/api/recepcion-presencial';
import { nuevaClaveDeIdempotencia } from '@/lib/api/pagos';
import { aClaveDeDia } from '@/lib/fecha';
import {
  adelantoDe,
  finDeLaReserva,
  MOTIVO_EN_PALABRAS,
} from '@/lib/validacion/reserva';
import { formatearImporte } from '@/lib/formato';
import { mensajeParaUsuario } from '@/lib/http/errores';
import {
  hayErrores,
  validarPacientePresencial,
} from '@/lib/validacion/paciente';
import type {
  CitaRespuesta,
  DoctorListadoRespuesta,
  PacienteRespuesta,
} from '@/types/api';

const campo =
  'mt-2 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-emerald-700 disabled:opacity-50';
export function WalkInBookingDrawer({
  dia,
  doctores,
  onCerrar,
  onGuardada,
}: {
  readonly dia: Date;
  readonly doctores: readonly DoctorListadoRespuesta[];
  readonly onCerrar: () => void;
  readonly onGuardada: (cita: CitaRespuesta) => void;
}) {
  const [paciente, setPaciente] = useState<PacienteRespuesta>();
  const [nuevo, setNuevo] = useState(false);
  const [nombre, setNombre] = useState('');
  const [telefono, setTelefono] = useState('');
  const [nacimiento, setNacimiento] = useState('');
  const [hoy] = useState(() => new Date());
  const [errorFormulario, setErrorFormulario] = useState('');
  const idAyuda = useId();
  const [doctorId, setDoctor] = useState('');
  const [tipoId, setTipo] = useState('');
  const [fecha, setFecha] = useState(aClaveDeDia(dia));
  const [inicio, setInicio] = useState('');
  const [nota, setNota] = useState('');
  const [pago, setPago] = useState<'VERIFICADO' | 'PENDIENTE'>('VERIFICADO');
  const [porcentaje, setPorcentaje] = useState<30 | 100>(30);
  const [medio, setMedio] = useState<'EFECTIVO' | 'QR'>('EFECTIVO');
  const [clave] = useState(nuevaClaveDeIdempotencia);
  const bloqueo = useRef(false);
  const catalogo = useCatalogoOfertable(doctorId || undefined);
  const tratamiento = catalogo.data?.items.find((t) => t.id === tipoId);
  const huecos = useHuecosRecepcion(
    doctorId || undefined,
    fecha || undefined,
    tratamiento?.duracionMinutos,
    pago === 'VERIFICADO',
  );
  const delDia = huecos.data?.dias[0];
  const erroresPaciente = validarPacientePresencial(
    {
      nombreCompleto: nombre,
      telefonoContacto: telefono,
      fechaNacimiento: nacimiento,
    },
    hoy,
  );
  const agendar = useMutation({
    mutationFn: () => {
      if (
        (nuevo ? hayErrores(erroresPaciente) : !paciente) ||
        !tratamiento ||
        !delDia?.huecos.some((h) => h.inicioUtc === inicio)
      )
        throw new Error(
          'Seleccione un paciente, tratamiento y horario disponible.',
        );
      return agendarPresencial(
        {
          pacienteId: nuevo ? undefined : paciente!.id,
          doctorId,
          tipoTratamientoId: tratamiento.id,
          fechaHoraInicio: inicio,
          fechaHoraFin: finDeLaReserva(inicio, tratamiento.duracionMinutos),
          presencial: {
            pago,
            porcentaje,
            medio,
            nota: nota.trim() || undefined,
            nuevoPaciente: nuevo
              ? {
                  nombreCompleto: nombre.trim(),
                  telefonoContacto: telefono.trim(),
                  fechaNacimiento: nacimiento,
                }
              : undefined,
          },
        },
        clave,
      );
    },
    onSuccess: onGuardada,
    onSettled: () => {
      bloqueo.current = false;
    },
    onError: () => {
      void huecos.refetch();
    },
  });
  const adelanto = tratamiento ? adelantoDe(tratamiento.precioBase) : null;
  const valido =
    (nuevo ? !hayErrores(erroresPaciente) : !!paciente) &&
    !!doctorId &&
    !!fecha &&
    !!tratamiento &&
    !!inicio &&
    delDia?.huecos.some((h) => h.inicioUtc === inicio) &&
    !huecos.isFetching;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !agendar.isPending) onCerrar();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="max-h-[92dvh] overflow-y-auto bg-white sm:max-w-4xl"
      >
        <DialogTitle className="text-xl font-semibold text-[#065f46]">
          Agendar cita presencial
        </DialogTitle>
        <DialogDescription>
          Para atención en mostrador, por teléfono o WhatsApp. No requiere
          correo ni contraseña del paciente.
        </DialogDescription>
        <form
          onInvalidCapture={() =>
            setErrorFormulario('Revise los campos marcados antes de agendar.')
          }
          onSubmit={(e) => {
            e.preventDefault();
            setErrorFormulario('');
            if (!valido) {
              setErrorFormulario(
                'Complete los datos del paciente y seleccione un horario disponible.',
              );
              return;
            }
            if (!bloqueo.current) {
              bloqueo.current = true;
              agendar.mutate();
            }
          }}
          className="space-y-4"
        >
          <fieldset
            disabled={agendar.isPending}
            className="rounded-2xl border border-slate-200 p-4"
          >
            <h2 className="mb-4 text-lg font-semibold text-slate-900">
              1. Paciente
            </h2>
            {!nuevo ? (
              <>
                <BuscadorDePaciente
                  seleccionado={paciente}
                  onSeleccionar={setPaciente}
                />
                <Button
                  type="button"
                  variant="outline"
                  className="mt-3 text-[#047857]"
                  onClick={() => {
                    setNuevo(true);
                    setPaciente(undefined);
                    setErrorFormulario('');
                    agendar.reset();
                  }}
                >
                  + Nuevo paciente (registro presencial)
                </Button>
              </>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-slate-600">
                  Complete los datos y confirme al final. El paciente y su cita
                  se guardarán juntos.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-sm font-medium">
                    Nombre completo
                    <input
                      className={campo}
                      required
                      minLength={2}
                      maxLength={200}
                      value={nombre}
                      onChange={(e) => setNombre(e.target.value)}
                      autoComplete="name"
                      aria-label="Nombre completo"
                      aria-invalid={
                        !!nombre && !!erroresPaciente.nombreCompleto
                      }
                    />
                    {nombre && erroresPaciente.nombreCompleto && (
                      <span className="mt-1 block text-sm text-red-800">
                        {erroresPaciente.nombreCompleto}
                      </span>
                    )}
                  </label>
                  <label className="text-sm font-medium">
                    Teléfono / WhatsApp
                    <input
                      className={campo}
                      type="tel"
                      required
                      maxLength={20}
                      value={telefono}
                      onChange={(e) => setTelefono(e.target.value)}
                      autoComplete="tel"
                      aria-label="Teléfono / WhatsApp"
                      aria-invalid={
                        !!telefono && !!erroresPaciente.telefonoContacto
                      }
                    />
                    {telefono && erroresPaciente.telefonoContacto && (
                      <span className="mt-1 block text-sm text-red-800">
                        {erroresPaciente.telefonoContacto}
                      </span>
                    )}
                  </label>
                  <label className="text-sm font-medium">
                    Fecha de nacimiento
                    <input
                      className={campo}
                      type="date"
                      required
                      max={aClaveDeDia(hoy)}
                      value={nacimiento}
                      aria-label="Fecha de nacimiento"
                      aria-invalid={
                        !!nacimiento && !!erroresPaciente.fechaNacimiento
                      }
                      onChange={(e) => setNacimiento(e.target.value)}
                    />
                    {nacimiento && erroresPaciente.fechaNacimiento && (
                      <span className="mt-1 block text-sm text-red-800">
                        {erroresPaciente.fechaNacimiento}
                      </span>
                    )}
                  </label>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setNuevo(false);
                      setErrorFormulario('');
                      agendar.reset();
                    }}
                  >
                    Volver a buscar
                  </Button>
                </div>
              </div>
            )}
          </fieldset>
          <fieldset
            disabled={agendar.isPending}
            className="rounded-2xl border border-slate-200 p-4"
          >
            <legend className="px-2 text-lg font-semibold text-slate-900">
              2. Profesional, tratamiento y horario
            </legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-medium">
                Profesional
                <select
                  className={campo}
                  required
                  value={doctorId}
                  onChange={(e) => {
                    setDoctor(e.target.value);
                    setTipo('');
                    setInicio('');
                  }}
                >
                  <option value="">Seleccione un profesional</option>
                  {doctores.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.nombrePublico ??
                        `Profesional · ${d.numeroColegiatura}`}{' '}
                      · {especialidadLegible(d.especialidad)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm font-medium">
                Tratamiento
                <select
                  className={campo}
                  required
                  disabled={!doctorId || catalogo.isPending}
                  value={tipoId}
                  onChange={(e) => {
                    setTipo(e.target.value);
                    setInicio('');
                  }}
                >
                  <option value="">
                    {catalogo.isPending && doctorId
                      ? 'Cargando tratamientos…'
                      : 'Seleccione un tratamiento'}
                  </option>
                  {catalogo.data?.items.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.nombre} · {t.duracionMinutos} min
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {catalogo.isError && (
              <p role="alert" className="mt-2 text-sm text-red-800">
                No se pudo cargar el catálogo.{' '}
                <button
                  type="button"
                  className="underline"
                  onClick={() => void catalogo.refetch()}
                >
                  Reintentar
                </button>
              </p>
            )}
            {tratamiento && (
              <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 rounded-xl bg-emerald-50 p-4 text-sm text-[#065f46]">
                <span>
                  Duración: <strong>{tratamiento.duracionMinutos} min</strong>
                </span>
                <span>
                  Total:{' '}
                  <strong>{formatearImporte(tratamiento.precioBase)}</strong>
                </span>
                <span>
                  Adelanto 30%:{' '}
                  <strong>
                    {formatearImporte(adelanto ?? tratamiento.precioBase)}
                  </strong>
                </span>
              </div>
            )}
            <label className="mt-4 block max-w-xs text-sm font-medium">
              Fecha
              <input
                className={campo}
                type="date"
                required
                min={aClaveDeDia(new Date())}
                value={fecha}
                onChange={(e) => {
                  setFecha(e.target.value);
                  setInicio('');
                }}
              />
            </label>
            <div className="mt-4">
              <p className="mb-2 text-sm font-medium text-slate-700">
                Horarios disponibles
              </p>
              {!tratamiento ? (
                <p className="text-sm text-slate-500">
                  Seleccione un profesional y tratamiento.
                </p>
              ) : huecos.isPending ? (
                <p role="status">Consultando horarios…</p>
              ) : huecos.isError ? (
                <p role="alert">
                  No se pudo consultar la disponibilidad.{' '}
                  <button
                    type="button"
                    onClick={() => void huecos.refetch()}
                    className="underline"
                  >
                    Reintentar
                  </button>
                </p>
              ) : !delDia?.huecos.length ? (
                <p className="text-sm text-slate-600">
                  {delDia?.motivoSinHuecos
                    ? MOTIVO_EN_PALABRAS[delDia.motivoSinHuecos]
                    : 'No hay horarios para este día. Pruebe otra fecha.'}
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {delDia.huecos.map((h) => (
                    <button
                      key={h.inicioUtc}
                      type="button"
                      aria-pressed={h.inicioUtc === inicio}
                      onClick={() => setInicio(h.inicioUtc)}
                      className={`rounded-lg border px-4 py-2 text-sm font-medium ${h.inicioUtc === inicio ? 'border-[#047857] bg-[#047857] text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-emerald-50'}`}
                    >
                      {h.inicio}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <label className="mt-4 block text-sm font-medium">
              Motivo / Nota de recepción (opcional)
              <textarea
                className={campo}
                maxLength={500}
                rows={2}
                value={nota}
                onChange={(e) => setNota(e.target.value)}
                placeholder="Información de coordinación de la cita."
              />
            </label>
          </fieldset>
          <fieldset
            disabled={agendar.isPending}
            className="space-y-4 rounded-2xl border border-slate-200 p-4"
          >
            <legend className="px-2 text-lg font-semibold text-slate-900">
              3. Estado de pago en mostrador
            </legend>
            <label
              className={`flex gap-3 rounded-xl border p-4 ${pago === 'VERIFICADO' ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200'}`}
            >
              <input
                type="radio"
                name="pago-presencial"
                checked={pago === 'VERIFICADO'}
                onChange={() => setPago('VERIFICADO')}
              />
              <span className="text-sm">
                <strong className="block text-base text-slate-900">
                  Pago verificado en recepción
                </strong>
                Efectivo o QR ya comprobado. La cita queda asegurada.
              </span>
            </label>
            {pago === 'VERIFICADO' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-medium">
                  Medio de pago
                  <select
                    className={campo}
                    value={medio}
                    onChange={(e) =>
                      setMedio(e.target.value as 'EFECTIVO' | 'QR')
                    }
                  >
                    <option value="EFECTIVO">Efectivo</option>
                    <option value="QR">QR</option>
                  </select>
                </label>
                <label className="text-sm font-medium">
                  Importe recibido
                  <select
                    className={campo}
                    value={porcentaje}
                    onChange={(e) =>
                      setPorcentaje(Number(e.target.value) as 30 | 100)
                    }
                  >
                    <option value={30}>
                      Adelanto del 30%
                      {adelanto ? ` · ${formatearImporte(adelanto)}` : ''}
                    </option>
                    <option value={100}>
                      Pago total del 100%
                      {tratamiento
                        ? ` · ${formatearImporte(tratamiento.precioBase)}`
                        : ''}
                    </option>
                  </select>
                </label>
              </div>
            )}
            <label
              className={`flex gap-3 rounded-xl border p-4 ${pago === 'PENDIENTE' ? 'border-amber-400 bg-amber-50' : 'border-slate-200'}`}
            >
              <input
                type="radio"
                name="pago-presencial"
                checked={pago === 'PENDIENTE'}
                onChange={() => setPago('PENDIENTE')}
              />
              <span className="text-sm">
                <strong className="block text-base text-slate-900">
                  Dejar pendiente de pago (reserva 24 h)
                </strong>
                Se mantiene hasta 24 h o hasta 2 h antes de la cita, lo que
                ocurra primero.
              </span>
            </label>
          </fieldset>
          {agendar.isError && (
            <p
              role="alert"
              className="rounded-xl bg-red-50 p-4 text-sm text-red-800"
            >
              No se pudo guardar la cita. {mensajeParaUsuario(agendar.error)}{' '}
              Sus datos siguen en el formulario; puede corregirlos y reintentar.
            </p>
          )}
          {errorFormulario && (
            <p
              role="alert"
              className="rounded-xl bg-red-50 p-4 text-sm text-red-800"
            >
              {errorFormulario}
            </p>
          )}
          {!valido && (
            <p id={idAyuda} role="status" className="text-sm text-slate-600">
              {nuevo && hayErrores(erroresPaciente)
                ? Object.values(erroresPaciente).filter(Boolean).join(' ')
                : !nuevo && !paciente
                  ? 'Seleccione un paciente o complete un registro presencial nuevo.'
                  : 'Seleccione profesional, tratamiento, fecha y un horario disponible para confirmar.'}
            </p>
          )}
          <footer className="sticky -bottom-4 flex flex-wrap justify-end gap-3 border-t border-slate-200 bg-white py-4">
            <Button
              type="button"
              variant="outline"
              disabled={agendar.isPending}
              onClick={onCerrar}
            >
              Cerrar
            </Button>
            <Button
              type="submit"
              className="bg-[#047857] text-white hover:bg-[#065f46]"
              disabled={!valido || agendar.isPending}
              aria-describedby={!valido ? idAyuda : undefined}
            >
              {agendar.isPending
                ? nuevo
                  ? 'Registrando paciente y cita…'
                  : 'Agendando…'
                : 'Confirmar y agendar cita'}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
