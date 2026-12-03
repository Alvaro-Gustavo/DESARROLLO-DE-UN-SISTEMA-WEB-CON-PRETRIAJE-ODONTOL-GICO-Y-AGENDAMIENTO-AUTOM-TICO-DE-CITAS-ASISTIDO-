'use client';

import { AlertTriangleIcon, Loader2Icon } from 'lucide-react';
import { useId, useState } from 'react';

import { BuscadorDePaciente } from './buscador-de-paciente';
import { IndicadorRiesgo } from '@/components/asistencia/indicador-riesgo';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  finDeLaCita,
  formatearDiaLargo,
  formatearHora,
  instanteDesde,
  seSolapan,
} from '@/lib/fecha';
import { formatearDuracion, formatearImporte } from '@/lib/formato';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { useCatalogoOfertable } from '@/lib/query/use-agenda';
import type {
  AgendarCita,
  CitaRespuesta,
  DoctorListadoRespuesta,
  PacienteRespuesta,
} from '@/types/api';

/**
 * Formulario de agendamiento.
 *
 * TRES COSAS QUE NO SON EVIDENTES Y DECIDEN SI ESTO FUNCIONA:
 *
 * 1. `fechaHoraFin` la calcula el CLIENTE. El backend no la deriva del
 *    tratamiento: acepta la que le manden. Se calcula con `finDeLaCita` y se
 *    MUESTRA antes de enviar, para que una franja incoherente se vea.
 *
 * 2. El catalogo depende del doctor elegido. Cada odontologo tiene el suyo
 *    (`@@unique([doctorId, nombre])`), asi que cambiar de doctor invalida el
 *    tratamiento ya seleccionado — si no se limpiara, se enviaria el
 *    tratamiento de un colega.
 *
 * 3. El aviso de solapamiento es LOCAL y no es la garantia. La garantia es el
 *    `EXCLUDE USING gist` del motor; esto solo evita el viaje al servidor en el
 *    caso obvio. Si dos recepcionistas agendan a la vez, una recibira el 409 y
 *    ese 409 tiene la razon.
 */

interface Props {
  readonly abierto: boolean;
  readonly onCambioApertura: (abierto: boolean) => void;
  readonly dia: Date;
  readonly doctores: readonly DoctorListadoRespuesta[];
  readonly nombrePorDoctor: ReadonlyMap<string, string>;
  readonly citasDelDia: readonly CitaRespuesta[];
  readonly onAgendar: (cuerpo: AgendarCita) => void;
  readonly enviando: boolean;
}

export function DialogoAgendar({
  abierto,
  onCambioApertura,
  dia,
  doctores,
  nombrePorDoctor,
  citasDelDia,
  onAgendar,
  enviando,
}: Props) {
  const idDoctor = useId();
  const idTratamiento = useId();
  const idHora = useId();
  const idPaciente = useId();
  const idErrorGeneral = useId();

  const [paciente, setPaciente] = useState<PacienteRespuesta | undefined>(undefined);
  const [doctorId, setDoctorId] = useState('');
  const [tipoTratamientoId, setTipoTratamientoId] = useState('');
  const [hora, setHora] = useState('09:00');
  const [validado, setValidado] = useState(false);

  const catalogo = useCatalogoOfertable(doctorId === '' ? undefined : doctorId);
  const tratamientos = catalogo.data?.items ?? [];
  const tratamiento = tratamientos.find((t) => t.id === tipoTratamientoId);

  const inicioISO = instanteDesde(dia, hora);
  const finISO =
    tratamiento === undefined
      ? undefined
      : finDeLaCita(inicioISO, tratamiento.duracionMinutos);

  /**
   * Choque con una cita ya cargada del mismo doctor.
   *
   * Solo cuentan las que `ocupaAgenda`: una CANCELADA libera la franja, tal y
   * como hace el `WHERE` parcial del constraint. Replicar aqui esa condicion
   * seria un error; se usa el campo que el backend ya calculo.
   */
  const choque =
    finISO === undefined
      ? undefined
      : citasDelDia.find(
          (cita) =>
            cita.doctorId === doctorId &&
            cita.ocupaAgenda &&
            seSolapan(inicioISO, finISO, cita.fechaHoraInicio, cita.fechaHoraFin),
        );

  const faltantes = {
    paciente: paciente === undefined,
    doctor: doctorId === '',
    tratamiento: tipoTratamientoId === '',
  };
  const incompleto = Object.values(faltantes).some(Boolean);

  function manejarEnvio() {
    setValidado(true);

    if (incompleto || paciente === undefined || finISO === undefined) {
      return;
    }

    onAgendar({
      pacienteId: paciente.id,
      doctorId,
      tipoTratamientoId,
      fechaHoraInicio: inicioISO,
      fechaHoraFin: finISO,
    });
  }

  return (
    <Dialog open={abierto} onOpenChange={onCambioApertura}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Agendar cita</DialogTitle>
          <DialogDescription>
            Para el {formatearDiaLargo(dia)}. Cambie el dia en la agenda si
            necesita otra fecha.
          </DialogDescription>
        </DialogHeader>

        <form
          noValidate
          onSubmit={(evento) => {
            evento.preventDefault();
            manejarEnvio();
          }}
          className="space-y-5"
        >
          <div className="space-y-2">
            <Label htmlFor={idPaciente} id={`${idPaciente}-etiqueta`}>
              Paciente
            </Label>
            <BuscadorDePaciente
              seleccionado={paciente}
              onSeleccionar={setPaciente}
              invalido={validado && faltantes.paciente}
              idDescripcion={validado && faltantes.paciente ? idErrorGeneral : undefined}
            />
            {validado && faltantes.paciente && (
              <p id={idErrorGeneral} role="alert" className="text-sm text-destructive">
                Seleccione un paciente.
              </p>
            )}

            {/*
              RIESGO DE INASISTENCIA (Modulo 6, funcion 3), aqui y no en cada
              bloque de la agenda.

              Este es el momento en que el dato cambia una decision: todavia se
              puede pedir confirmacion telefonica, o no bloquear una franja
              codiciada. Pintarlo sobre cada cita del dia costaria una peticion
              por cita para un dato que rara vez altera la jornada ya cerrada.

              El componente se calla solo si falla o si no hay paciente: es
              informacion auxiliar y no debe competir con el formulario.
            */}
            {paciente !== undefined && (
              <IndicadorRiesgo pacienteId={paciente.id} />
            )}
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor={idDoctor}>Odontologo</Label>
              {/*
                <select> nativo y no un combobox propio: trae navegacion por
                teclado, busqueda por letra inicial y anuncio correcto en todos
                los lectores sin una linea de JavaScript.
              */}
              <select
                id={idDoctor}
                value={doctorId}
                onChange={(evento) => {
                  setDoctorId(evento.target.value);
                  // Obligatorio: el catalogo es por doctor, asi que el
                  // tratamiento elegido deja de ser valido al cambiar de
                  // profesional.
                  setTipoTratamientoId('');
                }}
                aria-invalid={validado && faltantes.doctor}
                className="h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <option value="">Seleccione…</option>
                {doctores.map((doctor) => (
                  <option key={doctor.id} value={doctor.id}>
                    {nombrePorDoctor.get(doctor.id) ?? doctor.especialidad}
                  </option>
                ))}
              </select>
              {validado && faltantes.doctor && (
                <p role="alert" className="text-sm text-destructive">
                  Seleccione un odontologo.
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor={idHora}>Hora de inicio</Label>
              <Input
                id={idHora}
                type="time"
                step={300}
                value={hora}
                onChange={(evento) => setHora(evento.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor={idTratamiento}>Tratamiento</Label>
            <select
              id={idTratamiento}
              value={tipoTratamientoId}
              onChange={(evento) => setTipoTratamientoId(evento.target.value)}
              disabled={doctorId === '' || catalogo.isPending}
              aria-invalid={validado && faltantes.tratamiento}
              aria-describedby={`${idTratamiento}-ayuda`}
              className="h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs disabled:opacity-50 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <option value="">
                {doctorId === '' ? 'Elija primero el odontologo' : 'Seleccione…'}
              </option>
              {tratamientos.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.nombre} · {formatearDuracion(item.duracionMinutos)} ·{' '}
                  {formatearImporte(item.precioBase)}
                </option>
              ))}
            </select>

            {/*
              EL ERROR SE DISTINGUE DEL VACIO, y hace falta decirlo porque la
              primera version de este bloque no lo hacia: si la peticion del
              catalogo fallaba, se mostraba "este odontologo no tiene
              tratamientos ofertables", que es una afirmacion sobre datos que
              nunca llegaron. Quien lo leyera iria a publicar un catalogo que ya
              existe, en vez de enterarse de que la llamada fallo.
            */}
            {catalogo.isError ? (
              <p
                id={`${idTratamiento}-ayuda`}
                role="alert"
                className="text-sm text-destructive"
              >
                No se pudo cargar el catalogo de este odontologo:{' '}
                {mensajeParaUsuario(catalogo.error)}
              </p>
            ) : (
              <p id={`${idTratamiento}-ayuda`} className="text-xs text-muted-foreground">
                {doctorId === ''
                  ? 'Cada odontologo tiene su propio catalogo.'
                  : catalogo.isPending
                    ? 'Cargando el catalogo del odontologo…'
                    : tratamientos.length === 0
                      ? 'Este odontologo no tiene tratamientos ofertables. Debe publicarlos en su catalogo antes de poder agendar.'
                      : 'Solo se listan los tratamientos en oferta.'}
              </p>
            )}

            {validado && faltantes.tratamiento && (
              <p role="alert" className="text-sm text-destructive">
                Seleccione un tratamiento.
              </p>
            )}
          </div>

          {/*
            La franja calculada se MUESTRA. Es la unica forma de que un error en
            el calculo del fin —que el backend aceptaria sin protestar— sea
            visible antes de guardarlo.
          */}
          {finISO !== undefined && (
            <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-foreground">
              Franja reservada:{' '}
              <span className="font-semibold tabular-nums">
                {formatearHora(inicioISO)} – {formatearHora(finISO)}
              </span>{' '}
              <span className="text-muted-foreground">
                ({formatearDuracion(tratamiento?.duracionMinutos ?? 0)})
              </span>
            </p>
          )}

          {choque !== undefined && (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-md border border-amber-600 bg-amber-50 px-3 py-2 text-sm text-amber-900"
            >
              <AlertTriangleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span>
                Ese odontologo ya tiene una cita de{' '}
                {formatearHora(choque.fechaHoraInicio)} a{' '}
                {formatearHora(choque.fechaHoraFin)}. El servidor rechazara el
                solapamiento; elija otra franja.
              </span>
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onCambioApertura(false)}
            >
              Cancelar
            </Button>
            {/*
              El boton se bloquea ante un choque conocido. No es una validacion
              de seguridad —el backend decide— sino evitar un viaje cuyo
              resultado ya se sabe.
            */}
            <Button
              type="submit"
              disabled={enviando || choque !== undefined}
              aria-busy={enviando}
            >
              {enviando && <Loader2Icon aria-hidden="true" className="animate-spin" />}
              Agendar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
