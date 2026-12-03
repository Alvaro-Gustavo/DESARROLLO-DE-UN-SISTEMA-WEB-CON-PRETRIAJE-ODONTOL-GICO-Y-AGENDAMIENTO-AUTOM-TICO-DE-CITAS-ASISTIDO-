'use client';

import { AlertCircleIcon, CalendarCheckIcon } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * Los tres estados de la bandeja de reprogramaciones.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * UNA BANDEJA VACIA ES UNA BUENA NOTICIA, Y EL TEXTO LO DICE
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Es la diferencia con el vacio de un catalogo —que significa «esto esta a medio
 * configurar»— y hasta con el de la agenda, que es neutro. Aqui el vacio
 * significa que no hay nadie esperando una llamada. Un texto que empujara a
 * «crear la primera solicitud» seria absurdo: las crea el paciente, no recepcion.
 */

/**
 * El esqueleto de carga.
 *
 * TRES FILAS Y NO UNA, con la forma aproximada de una fila real: cabecera,
 * motivo y pie de acciones. Un unico bloque gris no dice que va a aparecer, y el
 * salto cuando llegan los datos se nota mas. Es el mismo criterio que
 * `AgendaCargando`.
 *
 * `role="status"` con un texto en `sr-only` porque el esqueleto es puramente
 * visual: quien usa lector de pantalla necesita oir que se esta cargando, y los
 * bloques van `aria-hidden` para no anunciar tres divs vacios.
 */
export function BandejaCargando() {
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <span className="sr-only">Cargando las solicitudes pendientes...</span>
      {[0, 1, 2].map((fila) => (
        <div
          key={fila}
          aria-hidden="true"
          className="rounded-xl border border-border bg-card p-4"
        >
          <div className="flex items-center justify-between gap-4">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-5 w-24" />
          </div>
          <Skeleton className="mt-3 h-4 w-full" />
          <Skeleton className="mt-2 h-4 w-2/3" />
          <div className="mt-4 flex gap-2">
            <Skeleton className="h-9 w-28" />
            <Skeleton className="h-9 w-28" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function BandejaConError({
  mensaje,
  onReintentar,
}: {
  readonly mensaje: string;
  readonly onReintentar: () => void;
}) {
  return (
    <Alert variant="destructive" role="alert">
      <AlertCircleIcon aria-hidden="true" />
      <AlertTitle>No se pudo cargar la bandeja</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3">
        <span>{mensaje}</span>
        <Button type="button" variant="outline" size="sm" onClick={onReintentar}>
          Reintentar
        </Button>
      </AlertDescription>
    </Alert>
  );
}

export function BandejaVacia() {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/50 px-6 py-16 text-center">
      <CalendarCheckIcon
        aria-hidden="true"
        className="size-9 text-muted-foreground"
      />
      <h2 className="mt-4 text-base font-semibold text-foreground">
        No hay solicitudes pendientes
      </h2>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">
        Ningun paciente tiene abierto un tramite de cambio de fecha. Las
        solicitudes las abren los pacientes desde su portal y aparecen aqui con
        las mas antiguas primero.
      </p>
    </div>
  );
}
