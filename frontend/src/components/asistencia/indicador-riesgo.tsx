'use client';

import { Badge } from '@/components/ui/badge';
import { useRiesgoInasistencia } from '@/lib/query/use-asistencia';
import type { ConfianzaRiesgo, NivelRiesgo } from '@/types/api';

/**
 * Indicador de riesgo de inasistencia (Modulo 6, funcion 3).
 *
 * LO QUE ESTE COMPONENTE TIENE QUE EVITAR, antes que informar: que recepcion
 * trate a un paciente peor por una cifra. El score es una probabilidad estimada
 * sobre un historial que muchas veces tiene dos o tres citas; no es un juicio
 * sobre la persona. Por eso:
 *
 *   - `DESCONOCIDO` se muestra como "sin historial", NUNCA como riesgo bajo ni
 *     como advertencia. Es el caso mas frecuente en una clinica que arranca, y
 *     confundirlo con "bajo" afirmaria algo que el dato no sostiene.
 *   - La CONFIANZA se muestra siempre junto al nivel. Un "riesgo alto" con
 *     confianza insuficiente y otro con confianza alta no significan lo mismo, y
 *     enseñar solo el nivel los iguala.
 *   - Solo el nivel ALTO usa color de alerta. Si todo urge, nada urge.
 *
 * NO SE PINTA UN INDICADOR POR CADA CITA DE LA AGENDA, y es deliberado: seria
 * una peticion HTTP por cita y por dia, para un dato que casi nunca cambia el
 * curso de la jornada. Se consulta donde SI cambia una decision — al agendar,
 * cuando todavia se puede pedir confirmacion telefonica o dejar la franja a
 * otro—.
 */

const ETIQUETA_NIVEL: Record<NivelRiesgo, string> = {
  DESCONOCIDO: 'Sin historial',
  BAJO: 'Riesgo bajo',
  MEDIO: 'Riesgo medio',
  ALTO: 'Riesgo alto',
};

const COLOR_NIVEL: Record<NivelRiesgo, string> = {
  DESCONOCIDO: 'border-gray-300 bg-gray-50 text-gray-700',
  BAJO: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  MEDIO: 'border-amber-300 bg-amber-50 text-amber-900',
  ALTO: 'border-red-300 bg-red-50 text-red-900',
};

const ETIQUETA_CONFIANZA: Record<ConfianzaRiesgo, string> = {
  INSUFICIENTE: 'sin datos suficientes',
  BAJA: 'confianza baja',
  MEDIA: 'confianza media',
  ALTA: 'confianza alta',
};

interface Props {
  readonly pacienteId: string | undefined;
}

export function IndicadorRiesgo({ pacienteId }: Props) {
  const riesgo = useRiesgoInasistencia(pacienteId);

  if (pacienteId === undefined) {
    return null;
  }

  if (riesgo.isPending) {
    return (
      <p className="text-xs text-muted-foreground">Calculando historial…</p>
    );
  }

  /*
    El fallo se calla, y es una decision: esto es informacion auxiliar para
    agendar. Un error visible aqui competiria por la atencion con el formulario
    de alta de cita, que es lo que el usuario vino a hacer, y no hay nada que
    pueda corregir. Un PACIENTE recibe 403 y tampoco debe ver un error.
  */
  if (riesgo.isError || riesgo.data === undefined) {
    return null;
  }

  const { nivel, confianza, citasEvaluadas, score } = riesgo.data;
  const desconocido = nivel === 'DESCONOCIDO';

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <Badge className={COLOR_NIVEL[nivel]}>{ETIQUETA_NIVEL[nivel]}</Badge>

        {/*
          El porcentaje se oculta cuando no hay desenlaces. Mostrar "50%" junto
          a "sin historial" seria contradictorio: ese 50 es el valor neutro del
          suavizado de Laplace, no una estimacion sobre este paciente.
        */}
        {!desconocido && (
          <span className="text-xs tabular-nums text-muted-foreground">
            {Math.round(score * 100)}% estimado
          </span>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        {desconocido
          ? 'Este paciente no tiene citas con desenlace registrado todavia.'
          : `Sobre ${citasEvaluadas} cita(s) con desenlace — ${ETIQUETA_CONFIANZA[confianza]}.`}
      </p>
    </div>
  );
}
