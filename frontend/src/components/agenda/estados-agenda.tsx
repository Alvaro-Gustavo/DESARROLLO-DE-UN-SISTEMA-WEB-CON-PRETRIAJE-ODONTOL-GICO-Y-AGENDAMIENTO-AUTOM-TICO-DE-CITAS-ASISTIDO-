'use client';

import { AlertCircleIcon, CalendarPlusIcon, CalendarXIcon } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * Los tres estados de la agenda.
 *
 * El vacio de una agenda NO significa lo mismo que el de un catalogo: un dia sin
 * citas es normal y frecuente, no un sistema a medio configurar. Por eso el
 * texto no suena a error ni empuja a crear nada con urgencia — solo ofrece la
 * accion por si se buscaba eso.
 */

export function AgendaCargando() {
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <span className="sr-only">Cargando la agenda del dia...</span>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((columna) => (
          <div
            key={columna}
            aria-hidden="true"
            className="rounded-xl border border-border bg-card p-4"
          >
            <Skeleton className="h-5 w-2/5" />
            <div className="mt-4 space-y-3">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AgendaConError({
  mensaje,
  onReintentar,
}: {
  mensaje: string;
  onReintentar: () => void;
}) {
  return (
    <Alert variant="destructive" role="alert">
      <AlertCircleIcon aria-hidden="true" />
      <AlertTitle>No se pudo cargar la agenda</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3">
        <span>{mensaje}</span>
        <Button type="button" variant="outline" size="sm" onClick={onReintentar}>
          Reintentar
        </Button>
      </AlertDescription>
    </Alert>
  );
}

/**
 * `onAgendar` AUSENTE = vista del odontologo: su agenda vacia no le ofrece
 * agendar, porque esa operacion es de recepcion y el backend se la rechaza.
 */
export function DiaSinCitas({ onAgendar }: { onAgendar?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/50 px-6 py-16 text-center">
      <CalendarXIcon aria-hidden="true" className="size-9 text-muted-foreground" />
      <h2 className="mt-4 text-base font-semibold text-foreground">
        No hay citas para este dia
      </h2>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">
        {onAgendar === undefined
          ? 'No tiene citas registradas en la fecha seleccionada.'
          : 'Ningun odontologo tiene citas registradas en la fecha seleccionada.'}
      </p>
      {onAgendar !== undefined && (
        <Button type="button" variant="outline" className="mt-6" onClick={onAgendar}>
          <CalendarPlusIcon aria-hidden="true" />
          Agendar una cita
        </Button>
      )}
    </div>
  );
}

/** Columna de un doctor concreto que no tiene citas, con el resto del dia lleno. */
export function ColumnaSinCitas() {
  return (
    <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
      Sin citas
    </p>
  );
}

export function SinDoctores() {
  return (
    <Alert role="status">
      <CalendarXIcon aria-hidden="true" />
      <AlertTitle>No hay odontologos registrados</AlertTitle>
      <AlertDescription>
        La agenda se organiza por odontologo, asi que no hay columnas que mostrar
        hasta que exista al menos un perfil profesional dado de alta.
      </AlertDescription>
    </Alert>
  );
}
