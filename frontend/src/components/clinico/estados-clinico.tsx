'use client';

import {
  AlertCircleIcon,
  FileTextIcon,
  ShieldOffIcon,
  UserSearchIcon,
} from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

/** Los tres estados del historial clinico, mas los dos casos de acceso. */

export function ClinicoCargando({ filas = 3 }: { filas?: number }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <span className="sr-only">Cargando el historial clinico...</span>
      {Array.from({ length: filas }, (_, indice) => (
        <div
          key={indice}
          aria-hidden="true"
          className="rounded-xl border border-border bg-card p-4"
        >
          <Skeleton className="h-4 w-1/4" />
          <Skeleton className="mt-3 h-4 w-3/4" />
          <Skeleton className="mt-2 h-4 w-2/3" />
        </div>
      ))}
    </div>
  );
}

export function ClinicoConError({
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

export function SinPacienteElegido() {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/50 px-6 py-16 text-center">
      <UserSearchIcon aria-hidden="true" className="size-9 text-muted-foreground" />
      <h2 className="mt-4 text-base font-semibold text-foreground">
        Elija un paciente
      </h2>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">
        El historial clinico y el odontograma se consultan siempre sobre un
        paciente concreto.
      </p>
    </div>
  );
}

/**
 * VACIO DEL HISTORIAL — y el texto importa mas de lo habitual.
 *
 * Un odontologo solo recibe las fichas que **el** firmo: el backend acota el
 * listado por el token y no admite pedir las de otro. Asi que "sin actos" puede
 * significar dos cosas muy distintas —el paciente es nuevo, o lo trato un
 * colega— y la pantalla no puede distinguirlas.
 *
 * Decirlo evita la conclusion peligrosa: creer que un paciente no tiene
 * antecedentes cuando lo que ocurre es que no son visibles desde esta cuenta.
 */
export function HistorialVacio({
  esAuditor,
  onRegistrar,
}: {
  esAuditor: boolean;
  onRegistrar: () => void;
}) {
  return (
    <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center">
      <FileTextIcon aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
      <p className="mt-3 text-sm text-muted-foreground">
        {esAuditor
          ? 'Este paciente no tiene ningun acto clinico registrado por ningun profesional.'
          : 'No hay actos clinicos registrados por usted para este paciente. Si lo atendio otro odontologo, su historial no es visible desde esta cuenta.'}
      </p>
      {!esAuditor && (
        <Button type="button" variant="outline" className="mt-5" onClick={onRegistrar}>
          Registrar el primer acto
        </Button>
      )}
    </div>
  );
}

/**
 * Sin acceso clinico. Es el caso del RECEPCIONISTA.
 *
 * No es un fallo ni un permiso que falte configurar: el diagnostico es dato de
 * categoria especial y su acceso se rige por necesidad clinica, no por
 * pertenecer a la plantilla. Quien agenda y cobra no necesita saber que le
 * diagnosticaron al paciente.
 *
 * ESTA PANTALLA NO ES EL CONTROL DE ACCESO. Quien autoriza es el backend, en sus
 * guards y otra vez dentro de cada caso de uso; esto solo evita renderizar algo
 * que llegaria vacio con un 404.
 */
export function SinAccesoClinico() {
  return (
    <Alert role="status">
      <ShieldOffIcon aria-hidden="true" />
      <AlertTitle>Historial clinico no disponible para su rol</AlertTitle>
      <AlertDescription>
        El acceso al historial esta limitado al odontologo que firma los actos y
        a administracion en modo auditoria. Es una medida de minimo privilegio
        sobre dato de salud, no una restriccion de esta pantalla.
      </AlertDescription>
    </Alert>
  );
}

/** Odontograma sin ninguna pieza anotada todavia. */
export function OdontogramaVacio() {
  return (
    <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
      Ninguna pieza tiene anotaciones. El mapa muestra las 32 piezas permanentes
      como &laquo;sin registro&raquo; hasta que se anote alguna.
    </p>
  );
}
