'use client';

import { motion } from 'motion/react';

import { SinPresupuestos } from './estados-caja';
import { Badge } from '@/components/ui/badge';
import { formatearFecha } from '@/lib/fecha';
import { formatearImporte } from '@/lib/formato';
import type { EstadoPresupuesto, PresupuestoRespuesta } from '@/types/api';

/**
 * Presupuestos emitidos a un paciente.
 *
 * SOBRE `?estado=VENCIDO`: el filtro existe en la API y devuelve siempre vacio.
 * El estado VENCIDO se DERIVA comparando la fecha de vencimiento con el reloj y
 * nunca se escribe en la columna, asi que ese `WHERE` no puede coincidir con
 * nada. Es deuda registrada del backend. Aqui se filtra en cliente con el campo
 * `vencido`, que el backend si calcula y envia en cada fila.
 *
 * Tambien se muestran `estado` y `estadoAlmacenado` cuando difieren: son cosas
 * distintas y el propio contrato las separa. Un presupuesto que la base guarda
 * como ENVIADO pero que ya caduco se lee VENCIDO, y ocultarlo haria creer que
 * sigue siendo aceptable.
 */

const ETIQUETA: Record<EstadoPresupuesto, string> = {
  BORRADOR: 'Borrador',
  ENVIADO: 'Enviado',
  ACEPTADO: 'Aceptado',
  RECHAZADO: 'Rechazado',
  VENCIDO: 'Vencido',
};

const VARIANTE: Record<EstadoPresupuesto, 'default' | 'secondary' | 'outline'> = {
  BORRADOR: 'outline',
  ENVIADO: 'default',
  ACEPTADO: 'default',
  RECHAZADO: 'secondary',
  VENCIDO: 'secondary',
};

interface Props {
  readonly presupuestos: readonly PresupuestoRespuesta[];
  readonly seleccionadoId: string | undefined;
  readonly onSeleccionar: (presupuesto: PresupuestoRespuesta) => void;
}

export function ListaPresupuestos({
  presupuestos,
  seleccionadoId,
  onSeleccionar,
}: Props) {
  if (presupuestos.length === 0) {
    return <SinPresupuestos />;
  }

  return (
    <ul className="flex list-none flex-col gap-2 p-0">
      {presupuestos.map((presupuesto) => {
        const seleccionado = presupuesto.id === seleccionadoId;

        return (
          <motion.li key={presupuesto.id} layout>
            <button
              type="button"
              aria-pressed={seleccionado}
              onClick={() => onSeleccionar(presupuesto)}
              className={`w-full rounded-lg border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                seleccionado
                  ? 'border-foreground bg-muted/60'
                  : 'border-border hover:bg-muted/40'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <span className="text-lg font-semibold tabular-nums text-card-foreground">
                  {formatearImporte(presupuesto.total)}
                </span>
                <Badge variant={VARIANTE[presupuesto.estado]}>
                  {ETIQUETA[presupuesto.estado]}
                </Badge>
              </div>

              <p className="mt-1 text-xs text-muted-foreground">
                {presupuesto.items.length}{' '}
                {presupuesto.items.length === 1 ? 'linea' : 'lineas'} · emitido el{' '}
                {formatearFecha(presupuesto.creadoEn)}
                {presupuesto.fechaVencimiento !== null &&
                  ` · vence el ${formatearFecha(presupuesto.fechaVencimiento)}`}
              </p>

              {/*
                Se declara la diferencia entre lo derivado y lo almacenado en vez
                de esconderla: es informacion del contrato, no ruido interno.
              */}
              {presupuesto.estado !== presupuesto.estadoAlmacenado && (
                <p className="mt-1 text-xs text-amber-800">
                  Guardado como {ETIQUETA[presupuesto.estadoAlmacenado]}; se lee{' '}
                  {ETIQUETA[presupuesto.estado]} porque la vigencia expiro.
                </p>
              )}
            </button>
          </motion.li>
        );
      })}
    </ul>
  );
}
