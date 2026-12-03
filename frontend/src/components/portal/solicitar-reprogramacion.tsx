'use client';

import {
  CalendarClockIcon,
  CheckCircle2Icon,
  ClockIcon,
  Loader2Icon,
} from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useSolicitarReprogramacion } from '@/lib/query/use-reprogramaciones';
import {
  ANTICIPACION_MINIMA_HORAS,
  MOTIVO_DE_BLOQUEO_EN_PALABRAS,
  puedeSolicitarReprogramacion,
} from '@/lib/validacion/reprogramacion';
import type { CitaRespuesta, MiSolicitudReprogramacion } from '@/types/api';

/**
 * El paciente pide mover una de sus citas (RF-11, RN-12).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * EL BOTON Y EL DIALOGO VIVEN JUNTOS, Y ESO ES UNA DECISION
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Podria haber un unico dialogo en la pagina y un boton por fila que le pasara
 * la cita. Se hizo al reves —cada fila monta su propio boton con su dialogo—
 * porque el veredicto de RN-12 es POR CITA: una fila a 40 h se puede pedir y la
 * de al lado a 6 h no. Teniendo el veredicto aqui, el boton deshabilitado y su
 * explicacion salen del mismo calculo, y no hay forma de que la pantalla ofrezca
 * un boton habilitado para una cita que no lo admite.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * LAS 24 HORAS SE COMPRUEBAN AQUI PARA NO HACER UN VIAJE INUTIL, NADA MAS
 * ────────────────────────────────────────────────────────────────────────────
 *
 * La regla la impone el backend y responde 403. Esta comprobacion existe para
 * que el paciente lea la politica en vez de descubrirla con un error: ver
 * `lib/validacion/reprogramacion.ts`, donde esta probado que el calculo es una
 * resta de INSTANTES y por tanto no depende de la zona del navegador.
 *
 * EL RELOJ ES EL DEL NAVEGADOR, y es la limitacion que hay que nombrar: un reloj
 * local atrasado podria habilitar el boton a 23 h de la cita, y entonces el
 * servidor —que usa el suyo— responderia 403 con su mensaje. La pantalla queda
 * mas permisiva que la regla, nunca mas estricta, que es el lado correcto del
 * error. Es el mismo criterio que `minutosRestantesDe` declara para RN-05.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * LO QUE ESTA PANTALLA NO PUEDE SABER
 * ────────────────────────────────────────────────────────────────────────────
 *
 * 1. SI YA HAY UNA SOLICITUD ABIERTA para esta cita. El backend no publica
 *    ningun `GET` de solicitudes para el rol PACIENTE, asi que al recargar la
 *    pagina el boton vuelve a aparecer habilitado. Lo que se hace es recordar en
 *    MEMORIA lo enviado en esta sesion —`enviada`— para no invitar al doble
 *    envio; si el paciente insiste de todas formas, el indice unico parcial del
 *    backend lo frena con un 409 que `mensajeDeSolicitud` traduce. Es una deuda
 *    del contrato, y se cubre con una garantia de la base, no con un `if`.
 *
 * 2. CUANTAS VECES SE MOVIO YA (RN-13). `CitaRespuesta` no trae
 *    `vecesReprogramada`, asi que la tercera solicitud sale habilitada y el
 *    servidor la rechaza con 403 — y ese 403 SI llega con mensaje de dominio,
 *    porque el filtro del backend deja pasar el texto de los 403. El paciente lee
 *    el limite real en vez de una categoria vacia.
 */

/** El mismo tope que `MotivoDeReprogramacion.LONGITUD_MAXIMA` en el dominio. */
const LONGITUD_MAXIMA_MOTIVO = 500;

interface Props {
  readonly cita: CitaRespuesta;
  /**
   * La solicitud MAS RECIENTE sobre esta cita, si la hay, con su estado real
   * (`GET /reprogramaciones/mias`). Sobrevive a recargar la pagina, al
   * contrario que la memoria de pestana que se usaba antes.
   */
  readonly solicitud: MiSolicitudReprogramacion | undefined;
}

/** El desenlace de la ultima solicitud, en palabras del paciente. */
function EstadoDeSolicitud({
  solicitud,
}: {
  readonly solicitud: MiSolicitudReprogramacion;
}) {
  if (solicitud.estado === 'PENDIENTE') {
    return (
      <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900">
        <ClockIcon aria-hidden="true" className="size-3.5" />
        Cambio de horario solicitado: pendiente de revision. Recepcion le
        llamara para acordar la nueva hora.
      </p>
    );
  }

  if (solicitud.estado === 'APROBADA') {
    return (
      <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-900">
        <CheckCircle2Icon aria-hidden="true" className="size-3.5" />
        Cambio de horario aprobado: esta cita se movio a la nueva fecha.
      </p>
    );
  }

  return (
    <p className="mt-2 rounded-xl bg-red-50 px-2.5 py-1.5 text-xs text-red-800">
      <span className="font-medium">Su solicitud de cambio fue rechazada.</span>
      {solicitud.observacion !== null && <> Motivo: {solicitud.observacion}</>}
    </p>
  );
}

export function SolicitarReprogramacion({ cita, solicitud }: Props) {
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState('');
  const solicitar = useSolicitarReprogramacion();

  /*
    EL VEREDICTO SE CALCULA EN CADA RENDER, a proposito, y no se memoriza.

    Depende de `new Date()`: una cita a 24 h 10 min cruza el umbral mientras la
    pestaña sigue abierta. Congelarlo con `useState` perezoso —como hace
    `ReservarCita` con las fechas ofrecidas, donde si es correcto porque son
    claves de React— dejaria el boton habilitado despues del plazo. El calculo es
    una resta, asi que recalcularlo no cuesta nada.
  */
  const veredicto = puedeSolicitarReprogramacion(cita);

  const motivoLimpio = motivo.trim();
  const motivoValido =
    motivoLimpio.length > 0 && motivoLimpio.length <= LONGITUD_MAXIMA_MOTIVO;

  function enviar(): void {
    if (!motivoValido) {
      return;
    }

    solicitar.mutate(
      { citaId: cita.id, motivo: motivoLimpio },
      {
        onSuccess: () => {
          /*
            EL DIALOGO SE CIERRA SOLO AL ACERTAR, igual que el de confirmacion de
            pago. Si falla, se queda abierto con el motivo escrito: cerrarlo
            obligaria a redactarlo otra vez por un error que puede ser pasajero.
          */
          setAbierto(false);
          setMotivo('');
        },
      },
    );
  }

  /*
    PENDIENTE o APROBADA cierran la puerta a otra solicitud: la primera porque
    ya hay un tramite abierto (el indice unico lo impondria con un 409), la
    segunda porque esta cita quedo cancelada al moverse. Una RECHAZADA, en
    cambio, se muestra Y deja pedir otra vez si la regla lo permite.
  */
  if (solicitud !== undefined && solicitud.estado !== 'RECHAZADA') {
    return <EstadoDeSolicitud solicitud={solicitud} />;
  }

  const rechazo =
    solicitud?.estado === 'RECHAZADA' ? (
      <EstadoDeSolicitud solicitud={solicitud} />
    ) : null;

  if (!veredicto.permitida) {
    /*
      NO SE PINTA UN BOTON GRIS CUANDO EL ESTADO NO LO ADMITE, solo cuando el
      motivo es el plazo. La diferencia es util: en una cita completada o
      cancelada, un boton deshabilitado seria ruido permanente en el historial;
      en una cita proxima, es informacion —se podia pedir y ya no—.
    */
    if (veredicto.motivo === 'ESTADO_NO_REPROGRAMABLE') {
      // Una reserva sin pagar no se reprograma, pero conviene decir por que:
      // sin esto el boton simplemente no aparece y parece que no existe.
      if (cita.estado === 'RESERVADA') {
        return (
          <p className="mt-2 text-xs text-gray-600">
            Podra solicitar un cambio de horario cuando recepcion confirme el
            pago del adelanto.
          </p>
        );
      }
      return rechazo;
    }

    return (
      <>
        {rechazo}
        <p className="mt-2 text-xs text-gray-600">
          {MOTIVO_DE_BLOQUEO_EN_PALABRAS[veredicto.motivo]}
        </p>
      </>
    );
  }

  return (
    <>
      {rechazo}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="mt-2"
        onClick={() => setAbierto(true)}
      >
        <CalendarClockIcon aria-hidden="true" className="size-4" />
        Solicitar cambio de horario
      </Button>

      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Solicitar un cambio de horario</DialogTitle>
            <DialogDescription>
              Su cita no se mueve todavia. Recepcion revisa la solicitud, acuerda
              la nueva hora con el profesional y le llama.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <p className="text-sm text-gray-700">
              Cita actual:{' '}
              <strong className="tabular-nums">
                {new Date(cita.fechaHoraInicio).toLocaleString('es-BO', {
                  weekday: 'long',
                  day: '2-digit',
                  month: 'long',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </strong>
            </p>

            <label className="block text-sm text-gray-700">
              Motivo del cambio
              <textarea
                value={motivo}
                onChange={(evento) => setMotivo(evento.target.value)}
                maxLength={LONGITUD_MAXIMA_MOTIVO}
                rows={4}
                /*
                  `maxLength` ADEMAS de la comprobacion de longitud: el atributo
                  impide teclear mas, y la comprobacion cubre el pegado desde el
                  portapapeles en navegadores que lo permiten. El dominio lo
                  valida por tercera vez, que es el que manda.
                */
                placeholder="Cuentenos por que necesita otra fecha. Ayuda a recepcion a ofrecerle algo que le sirva."
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              />
            </label>

            <p className="text-xs text-gray-600">
              {motivoLimpio.length} de {LONGITUD_MAXIMA_MOTIVO} caracteres.
            </p>

            {/*
              EL ADELANTO YA PAGADO NO SE PIERDE, y decirlo aqui es lo que quita
              el miedo a pedir el cambio. RN-13 lo traslada integro: el asiento
              sigue siendo valido y la clinica no vuelve a cobrarlo. Sin esta
              frase, un paciente que ya pago el 30% preferiria no pedir nada.
            */}
            <p className="rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-700">
              Si ya pago el adelanto de esta cita, se traslada integro a la nueva
              fecha: no tendra que pagarlo otra vez. Las citas solo se pueden
              cambiar con al menos {ANTICIPACION_MINIMA_HORAS} horas de
              anticipacion, y un numero limitado de veces.
            </p>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setAbierto(false)}
              disabled={solicitar.isPending}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={enviar}
              disabled={!motivoValido || solicitar.isPending}
            >
              {solicitar.isPending && (
                <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
              )}
              {solicitar.isPending ? 'Enviando…' : 'Enviar solicitud'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
