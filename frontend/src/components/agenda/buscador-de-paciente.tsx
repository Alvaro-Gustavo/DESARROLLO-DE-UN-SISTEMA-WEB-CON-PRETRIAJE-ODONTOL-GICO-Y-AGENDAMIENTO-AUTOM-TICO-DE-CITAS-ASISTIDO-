'use client';

import { CheckIcon, Loader2Icon, SearchIcon } from 'lucide-react';
import { useId, useState } from 'react';

import { Input } from '@/components/ui/input';
import { useBusquedaDePacientes } from '@/lib/query/use-agenda';
import type { PacienteRespuesta } from '@/types/api';

/**
 * Selector de paciente contra `GET /pacientes?texto=`.
 *
 * NO ES UN `<datalist>` NI UN COMBOBOX ARIA COMPLETO, y la eleccion es
 * deliberada. Un combobox con `aria-activedescendant` y navegacion por flechas
 * implementado a mano es una de las piezas que peor salen: se rompe el foco, se
 * pierde el anuncio del lector, o ambas. Aqui hay un campo de texto y una lista
 * de BOTONES reales debajo: se recorre con Tab, se activa con Enter o Espacio,
 * y el lector anuncia cada opcion sin que haya que simular nada.
 *
 * El precio es que hacen falta varios Tab si la lista es larga. Se acota a 10
 * resultados por eso mismo.
 */

interface Props {
  readonly seleccionado: PacienteRespuesta | undefined;
  readonly onSeleccionar: (paciente: PacienteRespuesta | undefined) => void;
  readonly idDescripcion?: string;
  readonly invalido?: boolean;
}

export function BuscadorDePaciente({
  seleccionado,
  onSeleccionar,
  idDescripcion,
  invalido = false,
}: Props) {
  const idCampo = useId();
  const idResultados = useId();
  const [texto, setTexto] = useState('');

  const busqueda = useBusquedaDePacientes(texto);
  const resultados = busqueda.data?.items ?? [];
  const termino = texto.trim();

  if (seleccionado !== undefined) {
    return (
      <div className="flex items-center justify-between rounded-md border border-border bg-muted/40 px-3 py-2">
        <span className="flex items-center gap-2 text-sm text-foreground">
          <CheckIcon aria-hidden="true" className="size-4 text-emerald-700" />
          <span>
            {seleccionado.nombreCompleto}
            <span className="ml-2 text-xs text-muted-foreground">
              {seleccionado.edad} anos
              {seleccionado.esMenorDeEdad ? ' · menor de edad' : ''}
            </span>
          </span>
        </span>
        <button
          type="button"
          onClick={() => {
            onSeleccionar(undefined);
            setTexto('');
          }}
          className="rounded px-2 py-1 text-sm text-blue-800 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Cambiar
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="relative">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={idCampo}
          type="search"
          aria-label="Buscar paciente por nombre o teléfono"
          value={texto}
          onChange={(evento) => setTexto(evento.target.value)}
          placeholder="Busque por nombre o teléfono..."
          autoComplete="off"
          aria-invalid={invalido}
          aria-describedby={idDescripcion}
          aria-controls={idResultados}
          className="pl-9"
        />
        {busqueda.isFetching && (
          <Loader2Icon
            aria-hidden="true"
            className="absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
          />
        )}
      </div>

      {/*
        Region live con el recuento: sin esto, escribir en el campo no produce
        ningun anuncio y quien no ve la pantalla no sabe si hay resultados.
      */}
      <p aria-live="polite" className="sr-only">
        {termino.length < 2
          ? 'Escriba al menos dos caracteres para buscar.'
          : `${resultados.length} pacientes encontrados.`}
      </p>

      <div id={idResultados}>
        {termino.length >= 2 &&
          !busqueda.isPending &&
          resultados.length === 0 && (
            <p className="mt-2 rounded-md border border-dashed border-border px-3 py-4 text-center text-sm text-muted-foreground">
              Ningún paciente coincide con &laquo;{termino}&raquo;. Pruebe otro
              nombre o teléfono.
            </p>
          )}

        {resultados.length > 0 && (
          <ul className="mt-2 max-h-56 list-none overflow-y-auto rounded-md border border-border p-0">
            {resultados.map((paciente) => (
              <li
                key={paciente.id}
                className="border-b border-border last:border-b-0"
              >
                <button
                  type="button"
                  onClick={() => onSeleccionar(paciente)}
                  className="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <span className="text-sm text-foreground">
                    {paciente.nombreCompleto}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {paciente.edad} anos
                    {paciente.telefonoContacto !== null
                      ? ` · ${paciente.telefonoContacto}`
                      : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
