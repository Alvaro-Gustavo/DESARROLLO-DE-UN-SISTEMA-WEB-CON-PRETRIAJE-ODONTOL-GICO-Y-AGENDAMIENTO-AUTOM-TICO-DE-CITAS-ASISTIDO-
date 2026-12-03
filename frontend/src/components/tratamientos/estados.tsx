'use client';

import { AlertCircleIcon, PlusIcon, StethoscopeIcon } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * Los tres estados obligatorios del catalogo, en un solo archivo.
 *
 * Estan juntos a proposito: escritos donde se usan, es donde se olvida uno. El
 * vacio es el que mas se olvida, y es el unico que la persona ve el primer dia
 * que entra al sistema.
 */

/**
 * ESTADO DE CARGA.
 *
 * Es un esqueleto y no un spinner porque la pantalla ya sabe que forma va a
 * tener: reservar el hueco evita el salto de layout que se produce cuando el
 * contenido aterriza de golpe (y que ademas empuja el boton bajo el cursor justo
 * cuando alguien iba a pulsarlo).
 *
 * `role="status"` con `aria-live="polite"` para que un lector de pantalla anuncie
 * que se esta cargando; sin eso, para quien no ve la pantalla no ocurre nada.
 */
export function CatalogoCargando() {
  return (
    <div role="status" aria-live="polite" className="space-y-4">
      <span className="sr-only">Cargando su catalogo de tratamientos...</span>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((posicion) => (
          <div
            key={posicion}
            aria-hidden="true"
            className="rounded-xl border border-border bg-card p-5"
          >
            <Skeleton className="h-5 w-3/5" />
            <Skeleton className="mt-4 h-8 w-2/5" />
            <Skeleton className="mt-3 h-4 w-1/3" />
            <Skeleton className="mt-6 h-9 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * ESTADO DE ERROR.
 *
 * El texto sale de `mensajeParaUsuario`, que ya anade la referencia del `traceId`
 * cuando el fallo es del servidor. Ese identificador es lo unico que convierte
 * "error interno" en algo accionable: es lo que la persona dicta por telefono y
 * lo que permite encontrar el fallo real en el log.
 */
export function CatalogoConError({
  mensaje,
  onReintentar,
}: {
  mensaje: string;
  onReintentar: () => void;
}) {
  return (
    <Alert variant="destructive" role="alert">
      <AlertCircleIcon aria-hidden="true" />
      <AlertTitle>No se pudo cargar su catalogo</AlertTitle>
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
 * ESTADO VACIO del catalogo entero: el odontologo no ha creado nada todavia.
 *
 * Lleva la accion dentro. Un vacio que solo dice "no hay datos" deja a la
 * persona buscando el boton; este ofrece la unica salida util desde aqui.
 */
export function CatalogoVacio({ onCrear }: { onCrear: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/50 px-6 py-16 text-center">
      <StethoscopeIcon
        aria-hidden="true"
        className="size-10 text-muted-foreground"
      />
      <h2 className="mt-4 text-lg font-semibold text-foreground">
        Su catalogo esta vacio
      </h2>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">
        Los tratamientos que publique aqui son los que podra seleccionar
        recepcion al agendar una cita y al preparar un presupuesto. Cada
        odontologo tiene el suyo: nadie mas puede anadir ni cambiar nada en este.
      </p>
      <Button type="button" className="mt-6" onClick={onCrear}>
        <PlusIcon aria-hidden="true" />
        Anadir el primer tratamiento
      </Button>
    </div>
  );
}

/**
 * VACIO POR FILTRO, que no es lo mismo que catalogo vacio.
 *
 * Distinguirlos importa: "no tiene tratamientos" y "ninguno coincide con lo que
 * busca" llevan a acciones distintas, y confundirlos hace creer a alguien que
 * perdio sus datos.
 */
export function SinCoincidencias({
  busqueda,
  onLimpiar,
}: {
  busqueda: string;
  onLimpiar: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border px-6 py-14 text-center"
    >
      <p className="text-sm text-muted-foreground">
        {busqueda.length > 0 ? (
          <>
            Ningun tratamiento coincide con{' '}
            <span className="font-medium text-foreground">
              &laquo;{busqueda}&raquo;
            </span>
            .
          </>
        ) : (
          'No hay tratamientos en esta vista.'
        )}
      </p>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="mt-3"
        onClick={onLimpiar}
      >
        Ver todo el catalogo
      </Button>
    </div>
  );
}

/**
 * Pantalla para quien no tiene perfil de doctor.
 *
 * El backend responde 404 a `GET /doctores/mi-perfil` cuando quien pregunta no
 * es odontologo. No es un error que haya que disfrazar de fallo: es la respuesta
 * correcta, y aqui se traduce a lenguaje llano.
 */
export function SinPerfilDeDoctor() {
  return (
    <Alert role="status">
      <StethoscopeIcon aria-hidden="true" />
      <AlertTitle>Esta pantalla es del odontologo</AlertTitle>
      <AlertDescription>
        Su cuenta no tiene un perfil de odontologo asociado, asi que no hay un
        catalogo propio que administrar. El catalogo lo publica cada odontologo
        para sus propios tratamientos.
      </AlertDescription>
    </Alert>
  );
}
