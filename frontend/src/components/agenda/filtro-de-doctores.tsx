'use client';

import type { DoctorListadoRespuesta } from '@/types/api';

/**
 * Selector de que agendas se ven.
 *
 * Botones con `aria-pressed` y no casillas: son filtros de una misma vista, no
 * un formulario que se envie. El comportamiento es de conmutador, y eso es
 * exactamente lo que `aria-pressed` anuncia.
 *
 * SIEMPRE QUEDA AL MENOS UNO ACTIVO. Permitir apagarlos todos produce una
 * pantalla vacia que parece un fallo de carga: quitar el ultimo filtro no es una
 * intencion razonable, asi que el boton se deshabilita en vez de dejar el
 * resultado sin explicacion.
 */

interface Props {
  readonly doctores: readonly DoctorListadoRespuesta[];
  readonly nombrePorDoctor: ReadonlyMap<string, string>;
  readonly visibles: ReadonlySet<string>;
  readonly onAlternar: (doctorId: string) => void;
  readonly citasPorDoctor: ReadonlyMap<string, number>;
}

export function FiltroDeDoctores({
  doctores,
  nombrePorDoctor,
  visibles,
  onAlternar,
  citasPorDoctor,
}: Props) {
  return (
    <div
      role="group"
      aria-label="Odontologos visibles en la agenda"
      className="flex flex-wrap gap-2"
    >
      {doctores.map((doctor) => {
        const activo = visibles.has(doctor.id);
        const esElUltimo = activo && visibles.size === 1;

        return (
          <button
            key={doctor.id}
            type="button"
            aria-pressed={activo}
            disabled={esElUltimo}
            onClick={() => onAlternar(doctor.id)}
            title={
              esElUltimo
                ? 'Debe quedar al menos una agenda visible'
                : undefined
            }
            className={`rounded-full border px-3 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed ${
              activo
                ? 'border-foreground bg-foreground text-background'
                : 'border-border text-muted-foreground hover:text-foreground'
            }`}
          >
            {nombrePorDoctor.get(doctor.id) ?? doctor.especialidad}
            <span className="ml-1.5 tabular-nums opacity-70">
              {citasPorDoctor.get(doctor.id) ?? 0}
            </span>
          </button>
        );
      })}
    </div>
  );
}
