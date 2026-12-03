'use client';

import { AlertCircleIcon, ReceiptTextIcon, UserSearchIcon } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

export function CajaCargando({ filas = 3 }: { filas?: number }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <span className="sr-only">Cargando informacion de caja...</span>
      {Array.from({ length: filas }, (_, indice) => (
        <div
          key={indice}
          aria-hidden="true"
          className="rounded-xl border border-border bg-card p-4"
        >
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="mt-3 h-6 w-1/4" />
          <Skeleton className="mt-2 h-3 w-2/5" />
        </div>
      ))}
    </div>
  );
}

export function CajaConError({
  titulo,
  mensaje,
  onReintentar,
}: {
  titulo: string;
  mensaje: string;
  onReintentar: () => void;
}) {
  return (
    <Alert variant="destructive" role="alert">
      <AlertCircleIcon aria-hidden="true" />
      <AlertTitle>{titulo}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3">
        <span>{mensaje}</span>
        <Button type="button" variant="outline" size="sm" onClick={onReintentar}>
          Reintentar
        </Button>
      </AlertDescription>
    </Alert>
  );
}

/** Estado inicial de la caja: todavia no se eligio paciente. */
export function SinPacienteSeleccionado() {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/50 px-6 py-16 text-center">
      <UserSearchIcon aria-hidden="true" className="size-9 text-muted-foreground" />
      <h2 className="mt-4 text-base font-semibold text-foreground">
        Elija un paciente para empezar
      </h2>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">
        La caja trabaja siempre sobre la cuenta de un paciente concreto: sus
        presupuestos, sus movimientos y su saldo.
      </p>
    </div>
  );
}

export function SinPresupuestos() {
  return (
    <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center">
      <ReceiptTextIcon
        aria-hidden="true"
        className="mx-auto size-8 text-muted-foreground"
      />
      <p className="mt-3 text-sm text-muted-foreground">
        Este paciente no tiene presupuestos emitidos. Los emite el odontologo
        desde su propia pantalla.
      </p>
    </div>
  );
}

export function SinMovimientos() {
  return (
    <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
      Sin movimientos registrados. La cuenta de este paciente esta en cero.
    </p>
  );
}
