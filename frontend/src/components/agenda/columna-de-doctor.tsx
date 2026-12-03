'use client';

import { AnimatePresence, motion } from 'motion/react';

import { BloqueDeCita } from './bloque-de-cita';
import { ColumnaSinCitas } from './estados-agenda';
import type { CitaRespuesta, EstadoCita } from '@/types/api';

/**
 * Agenda de UN odontologo dentro de la vista multi-doctor.
 *
 * Las citas se ordenan por hora de inicio y NO se posicionan sobre una rejilla
 * horaria absoluta. La rejilla es la representacion obvia de una agenda, y se
 * descarto por una razon concreta: con tres columnas en una pantalla de
 * mostrador, una franja de las 07:00 a las 21:00 deja casi todo el alto vacio y
 * obliga a desplazarse para encontrar las cuatro citas del dia. Una lista
 * cronologica densa muestra la jornada completa de un vistazo, que es lo que
 * recepcion necesita para responder "¿a que hora tiene hueco el doctor?".
 */

interface Props {
  readonly nombreDoctor: string;
  readonly especialidad: string;
  readonly citas: readonly CitaRespuesta[];
  readonly nombrePorPaciente: ReadonlyMap<string, string>;
  readonly nombrePorTratamiento: ReadonlyMap<string, string>;
  readonly onCambiarEstado: (cita: CitaRespuesta, estado: EstadoCita) => void;
  readonly onConfirmarPago?: (cita: CitaRespuesta) => void;
  readonly cambiando: boolean;
  readonly citaResaltada?: string;
  readonly onVerAntecedente?: (cita: CitaRespuesta) => void;
}

export function ColumnaDeDoctor({
  nombreDoctor,
  especialidad,
  citas,
  nombrePorPaciente,
  nombrePorTratamiento,
  onCambiarEstado,
  onConfirmarPago,
  cambiando,
  citaResaltada,
  onVerAntecedente,
}: Props) {
  const ocupadas = citas.filter((cita) => cita.ocupaAgenda).length;

  return (
    <motion.section
      layout
      className="flex flex-col rounded-xl border border-border bg-muted/30 p-4"
      aria-label={`Agenda de ${nombreDoctor}`}
    >
      <header className="border-b border-border pb-3">
        <h3 className="text-sm font-semibold text-foreground">
          {nombreDoctor}
        </h3>
        <p className="text-xs text-muted-foreground">
          {especialidad} · {ocupadas}{' '}
          {ocupadas === 1 ? 'franja ocupada' : 'franjas ocupadas'}
        </p>
      </header>

      {citas.length === 0 ? (
        <div className="pt-3">
          <ColumnaSinCitas />
        </div>
      ) : (
        <ul className="mt-3 flex list-none flex-col gap-2 p-0">
          <AnimatePresence mode="popLayout" initial={false}>
            {citas.map((cita) => (
              <BloqueDeCita
                key={cita.id}
                cita={cita}
                nombrePaciente={nombrePorPaciente.get(cita.pacienteId)}
                nombreTratamiento={nombrePorTratamiento.get(
                  cita.tipoTratamientoId,
                )}
                onCambiarEstado={onCambiarEstado}
                onConfirmarPago={onConfirmarPago}
                cambiando={cambiando}
                resaltada={cita.id === citaResaltada}
                onVerAntecedente={onVerAntecedente}
              />
            ))}
          </AnimatePresence>
        </ul>
      )}
    </motion.section>
  );
}
