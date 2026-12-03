'use client';

import { PencilLineIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatearFechaYHora } from '@/lib/fecha';
import { PRESENTACION_DE_ESTADO, nombreDeLaPieza } from '@/lib/fdi';
import type { PiezaVigenteRespuesta } from '@/types/api';

/**
 * Panel de la pieza seleccionada en el odontograma.
 *
 * EL PUNTO DELICADO ES `observacion`. Llega `null` en dos situaciones que la
 * respuesta NO distingue:
 *
 *   1. La anotacion no llevaba observacion.
 *   2. La firmo otro profesional y el backend la oculta — esa columna viaja sin
 *      cifrar y es el unico campo del odontograma que puede contener algo
 *      parecido a un diagnostico, asi que solo la ve quien la escribio o el
 *      auditor.
 *
 * Como no se pueden distinguir, la interfaz **no afirma que no haya
 * observacion**: dice que no hay ninguna visible. Escribir "sin observaciones"
 * seria afirmar sobre un dato que quiza existe y no llego.
 */

interface Props {
  readonly numeroPieza: number;
  readonly pieza: PiezaVigenteRespuesta | undefined;
  readonly puedeAnotar: boolean;
  readonly onAnotar: () => void;
}

export function DetalleDePieza({
  numeroPieza,
  pieza,
  puedeAnotar,
  onAnotar,
}: Props) {
  const presentacion =
    pieza === undefined ? undefined : PRESENTACION_DE_ESTADO[pieza.estado];

  return (
    <section
      aria-label={`Pieza ${numeroPieza}`}
      className="rounded-xl border border-border bg-card p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-card-foreground">
            Pieza {numeroPieza}
          </h3>
          <p className="text-xs text-muted-foreground capitalize">
            {nombreDeLaPieza(numeroPieza)}
          </p>
        </div>
        {presentacion === undefined ? (
          <Badge variant="outline" className="border-dashed">
            Sin registro
          </Badge>
        ) : (
          <Badge variant="outline" className={presentacion.clase}>
            {presentacion.etiqueta}
          </Badge>
        )}
      </div>

      {pieza === undefined ? (
        <p className="mt-3 text-sm text-muted-foreground">
          Esta pieza no tiene ninguna anotacion en el historial. No significa que
          este sana: significa que nadie la ha evaluado todavia.
        </p>
      ) : (
        <div className="mt-3 space-y-2 text-sm">
          <p className="text-muted-foreground">
            Anotada el{' '}
            <span className="text-card-foreground">
              {formatearFechaYHora(pieza.registradoEn)}
            </span>
          </p>

          {pieza.observacion === null ? (
            <p className="text-muted-foreground">
              Sin observacion visible desde esta cuenta.
            </p>
          ) : (
            <blockquote className="rounded-md border-l-2 border-border bg-muted/40 py-2 pl-3 text-card-foreground">
              {pieza.observacion}
            </blockquote>
          )}

          {pieza.requiereTratamiento && (
            <p className="text-amber-800">Requiere tratamiento.</p>
          )}
        </div>
      )}

      {puedeAnotar && (
        <Button type="button" variant="outline" className="mt-4" onClick={onAnotar}>
          <PencilLineIcon aria-hidden="true" />
          Anotar estado de esta pieza
        </Button>
      )}

      {/*
        Se dice aqui, junto al boton, y no en una nota al pie: anotar de nuevo NO
        corrige la anotacion anterior. Ambas quedan, y el consolidado toma la mas
        reciente. Es la diferencia entre un historial y un formulario.
      */}
      {puedeAnotar && pieza !== undefined && (
        <p className="mt-2 text-xs text-muted-foreground">
          Una anotacion nueva no sustituye a la anterior: se agrega al historial y
          pasa a ser la vigente.
        </p>
      )}
    </section>
  );
}
