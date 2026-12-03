'use client';

import { useEffect, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { minutosRestantesDe, plazoEnPalabras } from '@/lib/validacion/reserva';
import type { CitaRespuesta } from '@/types/api';

/**
 * El reloj de una reserva pendiente de pago (RN-05).
 *
 * ES LO UNICO ACCIONABLE QUE EL PACIENTE RECIBE AL RESERVAR. Sin este aviso, una
 * reserva se expira en silencio y el paciente se presenta a una cita que el barrido
 * borro — o, peor, no se presenta a ninguna y no entiende por que perdio la franja.
 *
 * SE ACTUALIZA CADA MINUTO, no cada segundo. Un contador al segundo transmite
 * urgencia que el plazo no tiene —son horas— y obliga a repintar sesenta veces mas.
 * Al minuto, el numero que se muestra nunca lleva mas de 60 s de retraso, que sobre
 * un plazo de horas es irrelevante.
 *
 * EL RELOJ ES EL DEL NAVEGADOR, y eso es una limitacion que conviene nombrar: un
 * reloj local desajustado mostrara un plazo equivocado. No es grave porque la
 * autoridad es el servidor —el barrido actua sobre `reserva_expira_en` en la base,
 * no sobre lo que esta pantalla crea— pero por eso el aviso dice «aproximadamente»
 * donde el margen es estrecho, en vez de presentarse como exacto.
 */

/** Un minuto. Ver la cabecera: al segundo seria urgencia falsa y 60x repintados. */
const CADENCIA_MS = 60_000;

/** Por debajo de esto el aviso pasa a rojo: es el ultimo momento util para pagar. */
const UMBRAL_DE_URGENCIA_MINUTOS = 60;

interface Props {
  readonly cita: CitaRespuesta;
}

export function AvisoDeReserva({ cita }: Props) {
  /*
    `reservaExpiraEn` PUEDE SER NULL y el tipo lo dice. Se comprueba aqui y no en
    el padre para que este componente sea seguro de usar con cualquier cita: una
    AGENDADA que conserva su plazo historico no debe mostrar un reloj, porque ya
    no hay nada que vencer.
  */
  const plazo = cita.reservaExpiraEn;

  const [restantes, setRestantes] = useState(() =>
    plazo === null ? 0 : minutosRestantesDe(plazo),
  );

  useEffect(() => {
    if (plazo === null) {
      return;
    }

    const temporizador = setInterval(() => {
      setRestantes(minutosRestantesDe(plazo));
    }, CADENCIA_MS);

    return () => clearInterval(temporizador);
  }, [plazo]);

  if (plazo === null || cita.estado !== 'RESERVADA') {
    return null;
  }

  const vencido = restantes <= 0;
  const urgente = !vencido && restantes <= UMBRAL_DE_URGENCIA_MINUTOS;

  return (
    <div
      /*
        `role="status"` Y NO `role="alert"`. Un alert interrumpe al lector de
        pantalla cada vez que el texto cambia, y este cambia cada minuto: seria
        una interrupcion por minuto durante horas. `status` lo anuncia cuando el
        usuario llega, que es cuando importa.
      */
      role="status"
      className={`mt-2 rounded-md border p-2 text-xs ${
        vencido
          ? 'border-gray-300 bg-gray-50 text-gray-700'
          : urgente
            ? 'border-red-300 bg-red-50 text-red-800'
            : 'border-amber-300 bg-amber-50 text-amber-900'
      }`}
    >
      <span className="font-medium">
        {vencido
          ? 'El plazo de esta reserva vencio.'
          : `${plazoEnPalabras(restantes)} para confirmar el pago.`}
      </span>{' '}
      {vencido ? (
        <>
          La franja pudo volver a ofertarse. Si no pago, reserve de nuevo.
        </>
      ) : (
        <>
          Pague el adelanto por QR y recepcion lo verificara. Plazo hasta las{' '}
          {new Date(plazo).toLocaleString('es-BO', {
            hour: '2-digit',
            minute: '2-digit',
            day: '2-digit',
            month: 'short',
          })}
          .
        </>
      )}
    </div>
  );
}

/**
 * Distintivo de estado para la lista de citas del portal.
 *
 * SEPARADO DEL RELOJ a proposito: el estado lo lleva toda cita y el reloj solo las
 * RESERVADAS. Unirlos obligaria al padre a decidir cual pintar, que es la decision
 * que estos dos componentes existen para quitarle.
 */
export function DistintivoDeEstado({
  estado,
  texto,
}: {
  readonly estado: CitaRespuesta['estado'];
  readonly texto: string;
}) {
  return (
    <Badge variant="outline" className={COLOR_DEL_ESTADO[estado]}>
      {texto}
    </Badge>
  );
}

/**
 * Color de cada estado para el paciente.
 *
 * AMBAR PARA LO QUE PIDE ACCION, VERDE PARA LO ASEGURADO, gris para lo que ya
 * paso. La jerarquia es la de la pregunta que el paciente se hace al mirar la
 * lista: «¿tengo que hacer algo?».
 *
 * TEXTO BLANCO SOLO SOBRE TONOS 700. Sobre `emerald-600` el blanco se queda en
 * ~3,8:1, por debajo del 4,5:1 que WCAG 2.2 (1.4.3) exige a un texto de este
 * tamano; `emerald-700` y `teal-700` lo superan. Los fondos claros llevan texto
 * del tono 900 por la misma razon.
 */
const COLOR_DEL_ESTADO: Record<CitaRespuesta['estado'], string> = {
  RESERVADA: 'border-amber-300 bg-amber-100 text-amber-900',
  AGENDADA: 'border-transparent bg-emerald-700 text-white',
  CONFIRMADA: 'border-transparent bg-teal-700 text-white',
  CHECKIN: 'border-sky-300 bg-sky-100 text-sky-900',
  EN_ATENCION: 'border-sky-300 bg-sky-100 text-sky-900',
  COMPLETADA: 'border-slate-300 bg-slate-100 text-slate-700',
  CANCELADA: 'border-gray-300 bg-gray-100 text-gray-600',
  NO_ASISTIO: 'border-gray-300 bg-gray-100 text-gray-600',
  EXPIRADA: 'border-gray-300 bg-gray-100 text-gray-600',
};
