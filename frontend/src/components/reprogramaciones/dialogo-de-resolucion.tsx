'use client';

import { CalendarClockIcon, Loader2Icon, TriangleAlertIcon } from 'lucide-react';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatearDiaLargo, formatearHora } from '@/lib/fecha';
import { formatearDuracion } from '@/lib/formato';
import { useDisponibilidad } from '@/lib/query/use-horarios';
import { useResolverReprogramacion } from '@/lib/query/use-reprogramaciones';
import { fechasOfrecidas } from '@/lib/validacion/reserva';
import { duracionDeLaSolicitud } from '@/lib/validacion/reprogramacion';
import type { SolicitudPendienteRespuesta } from '@/types/api';

/**
 * Resolucion de un tramite de reprogramacion por recepcion (RF-12, RN-13).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * APROBAR EXIGE ELEGIR LA FRANJA. NO HAY «APROBAR Y DECIDIR DESPUES»
 * ────────────────────────────────────────────────────────────────────────────
 *
 * El backend no lo permite —`PATCH` sin `fechaHoraInicio` da 400
 * (`FranjaNuevaNoDeclaradaError`)— y la razon es de negocio, no de contrato: una
 * solicitud «aprobada» sin fecha dejaria al paciente con su cita original
 * cancelada y ninguna nueva. El tramite se cierra con la fecha ya acordada con
 * el odontologo, que es el trabajo real de recepcion: llamar, acordar, y
 * entonces asentar.
 *
 * LOS HUECOS SALEN DE `GET /disponibilidad`, el mismo endpoint que usa el
 * paciente al reservar y la pantalla de jornada del odontologo. No se escribe una
 * hora a mano: la rejilla ya aplica la jornada laboral, las excepciones de
 * calendario, las citas existentes y la anticipacion minima. Un campo de texto
 * libre permitiria asentar una cita a las 03:00 de un domingo, que el `EXCLUDE`
 * aceptaria sin protestar porque no es solapamiento.
 *
 * AUN ASI PUEDE FALLAR, y conviene no prometer lo contrario: entre que la
 * rejilla se trajo y recepcion pulsa, otro puesto puede ocupar la franja. Lo
 * decide el `EXCLUDE USING gist` de PostgreSQL y llega como 409 —o como el
 * `ConflictoDeConcurrenciaEnAgendaError` si dos aprobaciones se cruzan—, que
 * `mensajeDeResolucion` traduce. La rejilla es cortesia; la verdad esta en la
 * base.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * RECHAZAR EXIGE MOTIVO, APROBAR NO, Y LA ASIMETRIA ES LA REGLA
 * ────────────────────────────────────────────────────────────────────────────
 *
 * `ObservacionDeResolucion.exigida()` para el rechazo y `.opcional()` para la
 * aprobacion. Un rechazo sin explicacion es un «no» que nadie puede justificar
 * al paciente cuando llame a preguntar; una aprobacion se explica sola, porque
 * el resultado es la fecha nueva. El backend lo impone igualmente: rechazar sin
 * observacion da 400.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * RN-13 SE AVISA ANTES, NO DESPUES
 * ────────────────────────────────────────────────────────────────────────────
 *
 * `admiteOtraReprogramacion` lo DERIVA EL SERVIDOR de su propio tope, y aqui se
 * usa para deshabilitar la aprobacion con su motivo en vez de dejar que recepcion
 * acuerde una fecha por telefono y descubra el limite al pulsar. Deliberadamente
 * NO se escribe un `< 2` propio: si RN-13 cambiara, esta pantalla seguiria
 * avisando con el numero viejo.
 *
 * EL RECHAZO SIGUE DISPONIBLE en ese caso, y es lo correcto: el tramite hay que
 * cerrarlo igual, con la explicacion de que la cita ya se movio el maximo de
 * veces.
 */

/** Dias que se ofrecen para buscar la franja nueva. Dos semanas, como la reserva. */
const DIAS_OFRECIDOS = 14;

/** El mismo tope que `ObservacionDeResolucion.LONGITUD_MAXIMA` en el dominio. */
const LONGITUD_MAXIMA_OBSERVACION = 500;

type Decision = 'APROBADA' | 'RECHAZADA';

interface Props {
  /** `null` mientras no hay ningun tramite en resolucion. */
  readonly solicitud: SolicitudPendienteRespuesta | null;
  readonly abierto: boolean;
  readonly onCambioApertura: (abierto: boolean) => void;
}

function etiquetaDeFecha(fecha: string): string {
  return new Date(`${fecha}T00:00:00`).toLocaleDateString('es-BO', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  });
}

export function DialogoDeResolucion({
  solicitud,
  abierto,
  onCambioApertura,
}: Props) {
  const [decision, setDecision] = useState<Decision | null>(null);
  const [fecha, setFecha] = useState<string | undefined>(undefined);
  const [inicioElegido, setInicioElegido] = useState<string | undefined>(
    undefined,
  );
  const [observacion, setObservacion] = useState('');

  /*
    Las fechas se calculan una vez por montaje, no en cada render: `fechasOfrecidas`
    llama a `new Date()` y recalcularla daria arrays distintos, y con ellos claves
    de React distintas para los mismos botones. Mismo patron que `ReservarCita`.
  */
  const [fechas] = useState(() => fechasOfrecidas(DIAS_OFRECIDOS));

  const resolver = useResolverReprogramacion();

  /*
    LA DURACION SE DEDUCE DE LA FRANJA ORIGINAL porque la fila de la bandeja no
    trae `duracionMinutos`. Ver `duracionDeLaSolicitud`, donde esta razonado por
    que aqui si es correcto restar fechas y en el dialogo de cobro no lo era.

    Se usa SOLO para pedir huecos donde quepa. El fin de la cita nueva lo calcula
    el backend desde la cita original: el cuerpo del PATCH no admite
    `fechaHoraFin`, asi que un error de medida aqui no puede guardar una franja
    equivocada — solo ofrecer huecos de mas o de menos.
  */
  const duracion =
    solicitud === null
      ? undefined
      : duracionDeLaSolicitud(solicitud.citaInicio, solicitud.citaFin);

  const huecos = useDisponibilidad(
    /*
      `undefined` mientras no haya decision de aprobar o dia elegido: el hook no
      lanza la peticion sin `doctorId`, asi que abrir el dialogo para rechazar no
      consulta una disponibilidad que nadie va a mirar.
    */
    decision === 'APROBADA' && fecha !== undefined
      ? solicitud?.doctorId
      : undefined,
    fecha ?? '',
    fecha ?? '',
    duracion ?? 30,
  );

  function cerrar(abierta: boolean): void {
    onCambioApertura(abierta);

    if (!abierta) {
      // Se limpia TODO al cerrar: dejar la decision y la hora elegidas haria que
      // el siguiente tramite se abriera con la franja del anterior preseleccionada.
      setDecision(null);
      setFecha(undefined);
      setInicioElegido(undefined);
      setObservacion('');
    }
  }

  const observacionLimpia = observacion.trim();

  const puedeEnviar =
    solicitud !== null &&
    (decision === 'APROBADA'
      ? inicioElegido !== undefined && solicitud.admiteOtraReprogramacion
      : decision === 'RECHAZADA' && observacionLimpia.length > 0);

  function enviar(): void {
    if (solicitud === null || decision === null || !puedeEnviar) {
      return;
    }

    resolver.mutate(
      {
        solicitudId: solicitud.id,
        citaOriginalInicio: solicitud.citaInicio,
        cuerpo:
          decision === 'APROBADA'
            ? {
                decision,
                fechaHoraInicio: inicioElegido,
                /*
                  LA OBSERVACION VACIA NO SE ENVIA COMO CADENA VACIA: se omite.
                  `ObservacionDeResolucion.opcional()` trata la cadena vacia como
                  `undefined`, pero mandar `""` haria que el DTO la validara como
                  texto y el dominio la descartara despues — dos capas razonando
                  distinto sobre el mismo valor. Se omite aqui y no hay ambiguedad.
                */
                ...(observacionLimpia.length > 0
                  ? { observacion: observacionLimpia }
                  : {}),
              }
            : { decision, observacion: observacionLimpia },
      },
      {
        // Solo se cierra al acertar. Si falla —franja ocupada, tramite ya
        // resuelto— se queda abierto con lo elegido, para poder cambiar la hora
        // sin volver a empezar.
        onSuccess: () => cerrar(false),
      },
    );
  }

  const dia = huecos.data?.dias[0];

  return (
    <Dialog open={abierto} onOpenChange={cerrar}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarClockIcon aria-hidden="true" className="size-5" />
            Resolver la solicitud de cambio
          </DialogTitle>
          <DialogDescription>
            Acuerde la fecha con el odontologo antes de aprobar. Al aprobar, la
            cita actual queda cancelada y se crea una nueva en la franja elegida.
          </DialogDescription>
        </DialogHeader>

        {solicitud !== null && (
          <div className="space-y-4">
            <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-muted-foreground">Paciente</dt>
              <dd className="font-medium text-foreground">
                {solicitud.nombrePaciente}
              </dd>

              <dt className="text-muted-foreground">Cita actual</dt>
              <dd className="font-medium tabular-nums text-foreground">
                {formatearDiaLargo(new Date(solicitud.citaInicio))},{' '}
                {formatearHora(solicitud.citaInicio)} –{' '}
                {formatearHora(solicitud.citaFin)}
              </dd>

              <dt className="text-muted-foreground">Duracion</dt>
              <dd className="font-medium tabular-nums text-foreground">
                {duracion === undefined
                  ? 'No resuelta'
                  : formatearDuracion(duracion)}
              </dd>

              <dt className="text-muted-foreground">Motivo del paciente</dt>
              <dd className="text-foreground">{solicitud.motivo}</dd>

              <dt className="text-muted-foreground">Veces reprogramada</dt>
              <dd className="font-medium tabular-nums text-foreground">
                {solicitud.vecesReprogramada}
              </dd>
            </dl>

            {/*
              EL AVISO DE RN-13, ANTES DE QUE RECEPCION LLAME AL PACIENTE. Sin el,
              el limite se descubriria al pulsar aprobar — despues de haber
              acordado una fecha por telefono.
            */}
            {!solicitud.admiteOtraReprogramacion && (
              <div
                role="status"
                className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
              >
                <TriangleAlertIcon
                  aria-hidden="true"
                  className="size-4 shrink-0"
                />
                <span>
                  Esta cita ya alcanzo el maximo de reprogramaciones permitidas.{' '}
                  <strong>No se puede aprobar</strong>: el sistema lo rechazaria.
                  Cierre el tramite rechazandolo y explique el limite al paciente.
                </span>
              </div>
            )}

            {/* ------------------------------------------- QUE SE VA A HACER */}
            <fieldset>
              <legend className="text-sm font-medium text-foreground">
                Decision
              </legend>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant={decision === 'APROBADA' ? 'default' : 'outline'}
                  aria-pressed={decision === 'APROBADA'}
                  disabled={!solicitud.admiteOtraReprogramacion}
                  onClick={() => setDecision('APROBADA')}
                >
                  Aprobar y mover la cita
                </Button>
                <Button
                  type="button"
                  variant={decision === 'RECHAZADA' ? 'default' : 'outline'}
                  aria-pressed={decision === 'RECHAZADA'}
                  onClick={() => setDecision('RECHAZADA')}
                >
                  Rechazar
                </Button>
              </div>
            </fieldset>

            {/* ------------------------------------------------- APROBACION */}
            {decision === 'APROBADA' && (
              <div className="space-y-3 rounded-lg border border-border p-3">
                <p className="text-sm font-medium text-foreground">
                  Nueva franja
                </p>

                <ul className="flex flex-wrap gap-2">
                  {fechas.slice(0, 7).map((f) => (
                    <li key={f}>
                      <Button
                        type="button"
                        size="sm"
                        variant={fecha === f ? 'default' : 'outline'}
                        aria-pressed={fecha === f}
                        onClick={() => {
                          setFecha(f);
                          // Cambiar de dia descarta la hora: pertenecia al dia
                          // anterior y enviarla seria asentar una fecha que
                          // recepcion ya no esta mirando.
                          setInicioElegido(undefined);
                        }}
                      >
                        {etiquetaDeFecha(f)}
                      </Button>
                    </li>
                  ))}
                </ul>

                <label className="block text-xs text-muted-foreground">
                  O elija otro dia
                  <select
                    value={fecha ?? ''}
                    onChange={(evento) => {
                      setFecha(evento.target.value || undefined);
                      setInicioElegido(undefined);
                    }}
                    className="mt-1 block w-full rounded-md border border-border px-2 py-1.5 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:w-64"
                  >
                    <option value="">Seleccione...</option>
                    {fechas.map((f) => (
                      <option key={f} value={f}>
                        {etiquetaDeFecha(f)}
                      </option>
                    ))}
                  </select>
                </label>

                {fecha !== undefined && (
                  <div>
                    {huecos.isPending ? (
                      <p className="text-sm text-muted-foreground">
                        Buscando horarios libres...
                      </p>
                    ) : huecos.isError ? (
                      <p role="alert" className="text-sm text-destructive">
                        No se pudo consultar la disponibilidad de ese dia.
                      </p>
                    ) : dia === undefined || dia.huecos.length === 0 ? (
                      <p className="rounded-md bg-muted p-3 text-sm text-foreground">
                        {/*
                          El motivo del backend si existe. Un «no hay huecos» a
                          secas no distingue «el odontologo no atiende ese dia»
                          de «ese dia esta lleno», y son dos llamadas distintas
                          al paciente.
                        */}
                        No hay huecos de {formatearDuracion(duracion ?? 0)} ese
                        dia
                        {dia?.motivoSinHuecos === null ||
                        dia?.motivoSinHuecos === undefined
                          ? '.'
                          : ` (${dia.motivoSinHuecos
                              .toLowerCase()
                              .replaceAll('_', ' ')}).`}
                      </p>
                    ) : (
                      <ul className="flex flex-wrap gap-2">
                        {dia.huecos.map((hueco) => (
                          <li key={hueco.inicioUtc}>
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                inicioElegido === hueco.inicioUtc
                                  ? 'default'
                                  : 'outline'
                              }
                              aria-pressed={inicioElegido === hueco.inicioUtc}
                              onClick={() => setInicioElegido(hueco.inicioUtc)}
                            >
                              {hueco.inicio}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {inicioElegido !== undefined && (
                  <Badge variant="secondary">
                    Se asentara el{' '}
                    {formatearDiaLargo(new Date(inicioElegido))} a las{' '}
                    {formatearHora(inicioElegido)}
                  </Badge>
                )}
              </div>
            )}

            {/* ---------------------------------- OBSERVACION, SIEMPRE QUE HAYA DECISION */}
            {decision !== null && (
              <label className="block text-sm text-foreground">
                {decision === 'RECHAZADA'
                  ? 'Motivo del rechazo (obligatorio)'
                  : 'Nota interna (opcional)'}
                <textarea
                  value={observacion}
                  onChange={(evento) => setObservacion(evento.target.value)}
                  maxLength={LONGITUD_MAXIMA_OBSERVACION}
                  rows={3}
                  placeholder={
                    decision === 'RECHAZADA'
                      ? 'Que se le explico al paciente. Queda registrado en el tramite.'
                      : 'Con quien se acordo la nueva fecha, por ejemplo.'
                  }
                  className="mt-1 block w-full rounded-md border border-border px-3 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                />
              </label>
            )}

            {/*
              EL ADELANTO NO SE VUELVE A COBRAR, y recepcion tiene que saberlo
              antes de aprobar: es la pregunta que el paciente va a hacer por
              telefono. RN-13 traslada el adelanto integro — el asiento del ledger
              sigue apuntando a la cita de origen y el saldo del paciente no
              cambia, porque el dinero no se movio: se movio la cita.
            */}
            <p className="text-xs text-muted-foreground">
              El adelanto ya pagado se conserva: no se devuelve ni se vuelve a
              cobrar, y el saldo del paciente no cambia. Al aprobar, la cita
              anterior aparecera como cancelada en la agenda y la nueva quedara
              encadenada a ella.
            </p>
          </div>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => cerrar(false)}
            disabled={resolver.isPending}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            onClick={enviar}
            disabled={!puedeEnviar || resolver.isPending}
          >
            {resolver.isPending && (
              <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
            )}
            {resolver.isPending
              ? 'Resolviendo…'
              : decision === 'RECHAZADA'
                ? 'Rechazar solicitud'
                : 'Aprobar y asentar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
