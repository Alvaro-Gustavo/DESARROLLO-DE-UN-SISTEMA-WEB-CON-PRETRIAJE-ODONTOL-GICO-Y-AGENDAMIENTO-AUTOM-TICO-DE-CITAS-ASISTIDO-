'use client';

import { motion } from 'motion/react';
import { useId } from 'react';
import { PretriajeBadge } from './antecedente-pretriaje-modal';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatearHora } from '@/lib/fecha';
import type { CitaRespuesta, EstadoCita } from '@/types/api';

/**
 * Una cita en la columna de su doctor.
 *
 * Las acciones NO estan escritas a mano: salen de `transicionesPermitidas`, que
 * calcula el backend a partir de la maquina de estados del dominio. Escribir
 * aqui "si esta AGENDADA, ofrecer confirmar y cancelar" seria mantener una
 * segunda copia de esa maquina, y la segunda copia siempre acaba divergiendo —
 * con el sintoma de un boton visible que responde 409 cada vez.
 */

/**
 * Como se lee cada estado y con que color.
 *
 * El color NUNCA va solo: cada estado lleva su etiqueta de texto (WCAG 2.2,
 * criterio 1.4.1). Un tono distinto de gris no informa a quien no lo distingue.
 */
const PRESENTACION: Record<
  EstadoCita,
  {
    etiqueta: string;
    clase: string;
    variante: 'default' | 'secondary' | 'outline';
  }
> = {
  /*
    RESERVADA Y EXPIRADA ENTRAN EN EL CIERRE DE LA FASE 4.

    Faltaban desde que el backend las añadio al enum, y el tipo lo ocultaba. Para
    el mostrador son los dos estados mas accionables de la agenda: una RESERVADA
    es dinero pendiente de verificar —y con reloj—, y una EXPIRADA explica por que
    una franja que alguien recordaba ocupada vuelve a estar libre.
  */
  RESERVADA: {
    etiqueta: 'Pendiente de pago',
    clase: 'border-l-orange-600',
    variante: 'outline',
  },
  AGENDADA: {
    etiqueta: 'Agendada',
    clase: 'border-l-blue-700',
    variante: 'outline',
  },
  CONFIRMADA: {
    etiqueta: 'Confirmada',
    clase: 'border-l-emerald-700',
    variante: 'default',
  },
  CHECKIN: {
    etiqueta: 'En sala',
    clase: 'border-l-amber-600',
    variante: 'default',
  },
  EN_ATENCION: {
    etiqueta: 'En atencion',
    clase: 'border-l-violet-700',
    variante: 'default',
  },
  COMPLETADA: {
    etiqueta: 'Completada',
    clase: 'border-l-gray-400',
    variante: 'secondary',
  },
  CANCELADA: {
    etiqueta: 'Cancelada',
    clase: 'border-l-gray-300',
    variante: 'secondary',
  },
  NO_ASISTIO: {
    etiqueta: 'No asistio',
    clase: 'border-l-red-700',
    variante: 'secondary',
  },
  EXPIRADA: {
    etiqueta: 'Reserva expirada',
    clase: 'border-l-gray-300',
    variante: 'secondary',
  },
};

const ACCION_DE_TRANSICION: Record<EstadoCita, string> = {
  /*
    No hay accion que lleve A RESERVADA desde el mostrador: ese estado solo lo
    produce el paciente al reservar. El texto existe para que el Record este
    completo; `transicionesPermitidas` nunca lo ofrece como destino.
  */
  RESERVADA: 'Reservar',
  /*
    «Reagendar» es lo que significa llegar a AGENDADA desde CONFIRMADA o desde
    otra cita ya firme. DESDE RESERVADA NO: ahi la misma transicion es confirmar
    el pago, lleva otro texto y —sobre todo— otro endpoint. Lo resuelve
    `textoDeAccion`, mas abajo.
  */
  AGENDADA: 'Reagendar',
  CONFIRMADA: 'Confirmar',
  CHECKIN: 'Registrar llegada',
  EN_ATENCION: 'Pasar a atencion',
  COMPLETADA: 'Completar',
  CANCELADA: 'Cancelar',
  NO_ASISTIO: 'No asistio',
  /** Lo produce el barrido, nunca una persona. */
  EXPIRADA: 'Expirada',
};

/**
 * Las transiciones que se pintan como boton.
 *
 * SE FILTRA EXPIRADA, que el backend si ofrece desde RESERVADA. Es legal en la
 * maquina de estados —y tiene que serlo, porque es la transicion que ejecuta el
 * barrido— pero no es una accion de mostrador: expirar una reserva a mano
 * significa declarar vencido un plazo que el reloj decide, y el texto del boton
 * («Expirada») no describe ninguna intencion que recepcion pueda tener. El
 * dominio ya lo dice: «lo produce el barrido, nunca una persona».
 *
 * Lo que queda para una reserva son las dos acciones reales: confirmar el pago o
 * cancelarla.
 */
const esAccionDeMostrador = (estado: EstadoCita): boolean =>
  estado !== 'EXPIRADA';

/**
 * Si llegar a `destino` desde el estado actual es confirmar un cobro.
 *
 * ES LA UNICA TRANSICION DE LA AGENDA QUE NO PASA POR `PATCH /citas/:id/estado`.
 * RESERVADA -> AGENDADA significa que recepcion verifico el adelanto del 30%, y
 * eso asienta dinero: va por `PATCH /citas/:id/confirmacion-de-pago`, con clave
 * de idempotencia y con un aviso previo. La misma transicion llegando desde
 * CONFIRMADA es un reagendamiento y no mueve nada.
 */
const esConfirmacionDePago = (
  actual: EstadoCita,
  destino: EstadoCita,
): boolean => actual === 'RESERVADA' && destino === 'AGENDADA';

const textoDeAccion = (actual: EstadoCita, destino: EstadoCita): string =>
  esConfirmacionDePago(actual, destino)
    ? 'Confirmar pago'
    : ACCION_DE_TRANSICION[destino];

interface Props {
  readonly cita: CitaRespuesta;
  readonly nombrePaciente: string | undefined;
  readonly nombreTratamiento: string | undefined;
  readonly onCambiarEstado: (cita: CitaRespuesta, estado: EstadoCita) => void;
  /**
   * Abre el aviso de confirmacion del adelanto. No cobra por si mismo.
   *
   * AUSENTE = este rol no confirma cobros (el odontologo en su agenda), y el
   * boton ni se pinta: el backend lo rechazaria con 403.
   */
  readonly onConfirmarPago?: (cita: CitaRespuesta) => void;
  readonly cambiando: boolean;
  readonly resaltada?: boolean;
  readonly onVerAntecedente?: (cita: CitaRespuesta) => void;
}

export function BloqueDeCita({
  cita,
  nombrePaciente,
  nombreTratamiento,
  onCambiarEstado,
  onConfirmarPago,
  cambiando,
  resaltada,
  onVerAntecedente,
}: Props) {
  const idTitulo = useId();
  const presentacion = PRESENTACION[cita.estado];
  const acciones = cita.transicionesPermitidas
    .filter(esAccionDeMostrador)
    .filter(
      (estado) =>
        onConfirmarPago !== undefined ||
        !esConfirmacionDePago(cita.estado, estado),
    );

  return (
    <motion.li
      id={`cita-${cita.id}`}
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16, ease: 'easeOut' }}
      aria-labelledby={idTitulo}
      className={`scroll-mt-24 rounded-lg border border-l-4 bg-card p-3 ${resaltada ? 'ring-2 ring-emerald-500 ring-offset-2' : ''} ${presentacion.clase} ${
        cita.ocupaAgenda ? '' : 'opacity-70'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p
          id={idTitulo}
          className="whitespace-nowrap text-sm font-semibold tabular-nums text-card-foreground"
        >
          {formatearHora(cita.fechaHoraInicio)} –{' '}
          {formatearHora(cita.fechaHoraFin)}
          <span className="ml-2 font-normal text-muted-foreground">
            {cita.duracionMinutos} min
          </span>
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Badge variant={presentacion.variante}>{presentacion.etiqueta}</Badge>
          {cita.triaje && onVerAntecedente && (
            <PretriajeBadge urgencia={cita.triaje.urgencia} />
          )}
        </div>
      </div>

      {/*
        El nombre puede faltar mientras se resuelve el paciente: se muestra el
        marcador en vez de dejar el hueco, para que la fila no cambie de alto al
        llegar el dato y desplace lo que hay debajo.
      */}
      <p className="mt-1 truncate text-sm text-card-foreground">
        {nombrePaciente ?? 'Paciente…'}
      </p>
      <p className="truncate text-xs text-muted-foreground">
        {nombreTratamiento ?? 'Tratamiento…'}
      </p>
      {cita.triaje && onVerAntecedente && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-3 border-emerald-200 text-[#047857] hover:bg-emerald-50"
          onClick={() => onVerAntecedente(cita)}
        >
          Ver antecedente
        </Button>
      )}

      {acciones.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-border pt-2.5">
          {acciones.map((estado) => (
            <Button
              key={estado}
              type="button"
              variant={
                estado === 'CANCELADA' || estado === 'NO_ASISTIO'
                  ? 'ghost'
                  : // Confirmar un cobro es la accion principal de una reserva:
                    // se distingue de «Cancelar», que esta a su lado.
                    esConfirmacionDePago(cita.estado, estado)
                    ? 'default'
                    : 'outline'
              }
              size="sm"
              disabled={cambiando}
              onClick={() =>
                esConfirmacionDePago(cita.estado, estado)
                  ? onConfirmarPago?.(cita)
                  : onCambiarEstado(cita, estado)
              }
            >
              {textoDeAccion(cita.estado, estado)}
            </Button>
          ))}
        </div>
      )}

      {/*
        `ocupaAgenda` refleja el WHERE parcial del EXCLUDE del backend: una cita
        CANCELADA libera la franja y otra puede ocuparla. Se dice explicitamente
        porque, si no, ver dos citas a la misma hora parece un error del sistema.
      */}
      {!cita.ocupaAgenda && (
        <p className="mt-2 text-xs text-muted-foreground">
          Ya no ocupa la franja: el horario esta libre para otra cita.
        </p>
      )}
    </motion.li>
  );
}
