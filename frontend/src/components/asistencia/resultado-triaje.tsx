'use client';

import { Badge } from '@/components/ui/badge';
import type { TriajeRespuesta, UrgenciaTriaje } from '@/types/api';

/**
 * Resultado de una clasificacion de triaje.
 *
 * LO QUE ESTA PANTALLA TIENE QUE COMUNICAR, antes que cualquier otra cosa: esto
 * **no es un diagnostico**. El backend lo marca en cada respuesta con
 * `esOrientativo: true` y aqui se muestra de forma visible, no como letra
 * pequena. Una recepcionista que lea "ENDODONCIA" sin ese contexto puede
 * transmitirle a un paciente que necesita una endodoncia, que es exactamente lo
 * que el alcance del proyecto prohibe (ASVS V13.2.1).
 */

const ETIQUETA_URGENCIA: Record<UrgenciaTriaje, string> = {
  ALTA: 'Urgencia alta',
  MEDIA: 'Urgencia media',
  BAJA: 'Urgencia baja',
};

/**
 * Color por nivel.
 *
 * Rojo solo para ALTA. Usar rojo tambien en MEDIA lo volveria ruido: si todo
 * urge, nada urge, y la senal que el clasificador aporta se pierde justo en el
 * caso que importa.
 */
const COLOR_URGENCIA: Record<UrgenciaTriaje, string> = {
  ALTA: 'border-red-300 bg-red-50 text-red-900',
  MEDIA: 'border-amber-300 bg-amber-50 text-amber-900',
  BAJA: 'border-gray-300 bg-gray-50 text-gray-800',
};

/** `ODONTOLOGIA_GENERAL` no se lee. Se muestra legible sin perder el valor real. */
const legible = (valor: string): string =>
  valor.charAt(0) + valor.slice(1).toLowerCase().replaceAll('_', ' ');

interface Props {
  readonly sesion: TriajeRespuesta;
}

export function ResultadoTriaje({ sesion }: Props) {
  return (
    <section
      aria-labelledby="titulo-resultado-triaje"
      className="rounded-xl border border-gray-300 p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="titulo-resultado-triaje"
          className="text-base font-semibold text-gray-800"
        >
          Sugerencia orientativa
        </h2>

        {/*
          La advertencia va ARRIBA y junto al resultado, no al pie. Al pie la lee
          quien ya decidio.
        */}
        <Badge className="border-blue-300 bg-blue-50 text-blue-900">
          No es un diagnostico
        </Badge>
      </div>

      <dl className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">
            Urgencia
          </dt>
          <dd
            className={`mt-1 inline-block rounded-lg border px-3 py-1 text-sm font-semibold ${COLOR_URGENCIA[sesion.urgencia]}`}
          >
            {ETIQUETA_URGENCIA[sesion.urgencia]}
          </dd>
        </div>

        <div>
          <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">
            Especialidad sugerida
          </dt>
          <dd className="mt-1 text-sm font-semibold text-gray-800">
            {legible(sesion.especialidadSugerida)}
          </dd>
        </div>
      </dl>

      <div className="mt-4">
        <h3 className="text-xs font-medium uppercase tracking-wide text-gray-500">
          Motivo
        </h3>
        <p className="mt-1 text-sm leading-relaxed text-gray-700">
          {sesion.razonamientoOrientativo}
        </p>
      </div>

      {/*
        EL IDENTIFICADOR SE MUESTRA, y no es un detalle tecnico de mas: es lo que
        se envia como `triajeSesionId` al agendar, y es lo que permite medir
        despues cuantas sugerencias se aceptaron. Sin el a la vista, la
        trazabilidad entre la sugerencia y la cita se pierde en el mostrador.
      */}
      <p className="mt-4 border-t border-gray-200 pt-3 text-xs text-gray-500">
        Referencia para agendar: <code className="font-mono">{sesion.id}</code>
      </p>
    </section>
  );
}
