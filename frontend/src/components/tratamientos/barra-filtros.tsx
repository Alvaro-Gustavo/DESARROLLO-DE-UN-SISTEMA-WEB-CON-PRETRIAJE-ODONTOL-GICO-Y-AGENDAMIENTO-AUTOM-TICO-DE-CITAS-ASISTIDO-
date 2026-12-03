'use client';

import { SearchIcon, XIcon } from 'lucide-react';
import { useId } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * Filtro por estado de oferta y busqueda por nombre.
 *
 * AMBOS FILTRAN EN EL NAVEGADOR, sobre el catalogo ya descargado, y por eso son
 * instantaneos. La API admite `?activo=`, pero usarlo obligaria a mantener tres
 * entradas de cache coherentes entre si cada vez que una actualizacion optimista
 * cambia el estado de una fila. El catalogo de un odontologo cabe de sobra en
 * una pagina; cuando no quepa, la pantalla lo dice.
 */

export type FiltroDeOferta = 'todos' | 'activos' | 'retirados';

const OPCIONES: readonly { valor: FiltroDeOferta; etiqueta: string }[] = [
  { valor: 'todos', etiqueta: 'Todos' },
  { valor: 'activos', etiqueta: 'En oferta' },
  { valor: 'retirados', etiqueta: 'Retirados' },
];

interface Props {
  readonly filtro: FiltroDeOferta;
  readonly onCambiarFiltro: (filtro: FiltroDeOferta) => void;
  readonly busqueda: string;
  readonly onCambiarBusqueda: (busqueda: string) => void;
  readonly conteos: Record<FiltroDeOferta, number>;
}

export function BarraDeFiltros({
  filtro,
  onCambiarFiltro,
  busqueda,
  onCambiarBusqueda,
  conteos,
}: Props) {
  const idBusqueda = useId();

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      {/*
        `role="tablist"` seria mentir: esto no revela paneles distintos, filtra
        una misma lista. Se modela como un grupo de botones con `aria-pressed`,
        que es lo que de verdad son, y asi el lector anuncia "pulsado".
      */}
      <div
        role="group"
        aria-label="Filtrar por estado de oferta"
        className="inline-flex rounded-lg border border-border bg-muted/50 p-1"
      >
        {OPCIONES.map((opcion) => {
          const seleccionado = filtro === opcion.valor;
          return (
            <button
              key={opcion.valor}
              type="button"
              aria-pressed={seleccionado}
              onClick={() => onCambiarFiltro(opcion.valor)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                seleccionado
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {opcion.etiqueta}
              <span className="ml-1.5 tabular-nums opacity-70">
                {conteos[opcion.valor]}
              </span>
            </button>
          );
        })}
      </div>

      <div className="relative sm:w-72">
        <label htmlFor={idBusqueda} className="sr-only">
          Buscar tratamiento por nombre
        </label>
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={idBusqueda}
          type="search"
          value={busqueda}
          onChange={(evento) => onCambiarBusqueda(evento.target.value)}
          placeholder="Buscar en su catalogo..."
          className="pl-9"
        />
        {busqueda.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onCambiarBusqueda('')}
            className="absolute top-1/2 right-1 size-7 -translate-y-1/2"
          >
            <XIcon aria-hidden="true" className="size-4" />
            <span className="sr-only">Limpiar la busqueda</span>
          </Button>
        )}
      </div>
    </div>
  );
}
