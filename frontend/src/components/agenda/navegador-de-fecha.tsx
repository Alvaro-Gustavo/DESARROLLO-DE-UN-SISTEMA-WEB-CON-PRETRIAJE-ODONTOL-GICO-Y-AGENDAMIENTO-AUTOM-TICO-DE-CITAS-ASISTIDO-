'use client';

import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { useId } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  aClaveDeDia,
  desdeClaveDeDia,
  esHoy,
  formatearDiaLargo,
  sumarDias,
} from '@/lib/fecha';

/**
 * Navegacion por dia de la agenda.
 *
 * El `<input type="date">` trabaja en `YYYY-MM-DD` **local**, que es justo lo que
 * `aClaveDeDia` y `desdeClaveDeDia` producen y consumen. La conversion a los
 * instantes ISO que entiende la API ocurre una sola vez, en `limitesDelDia`, y
 * nunca aqui: este componente no debe saber nada de zonas horarias.
 */

interface Props {
  readonly dia: Date;
  readonly onCambiarDia: (dia: Date) => void;
  readonly totalDeCitas: number;
}

export function NavegadorDeFecha({ dia, onCambiarDia, totalDeCitas }: Props) {
  const idFecha = useId();

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => onCambiarDia(sumarDias(dia, -1))}
        >
          <ChevronLeftIcon aria-hidden="true" />
          <span className="sr-only">Dia anterior</span>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => onCambiarDia(sumarDias(dia, 1))}
        >
          <ChevronRightIcon aria-hidden="true" />
          <span className="sr-only">Dia siguiente</span>
        </Button>
      </div>

      <Button
        type="button"
        variant={esHoy(dia) ? 'secondary' : 'outline'}
        onClick={() => onCambiarDia(new Date())}
        disabled={esHoy(dia)}
      >
        Hoy
      </Button>

      <div className="flex items-center gap-2">
        <label htmlFor={idFecha} className="sr-only">
          Fecha de la agenda
        </label>
        <Input
          id={idFecha}
          type="date"
          value={aClaveDeDia(dia)}
          onChange={(evento) => {
            const valor = evento.target.value;
            if (valor.length > 0) {
              onCambiarDia(desdeClaveDeDia(valor));
            }
          }}
          className="w-44"
        />
      </div>

      {/*
        El dia y el recuento se anuncian juntos en una region live: al navegar
        con los botones, quien usa lector de pantalla necesita saber a que dia
        llego y si tiene carga, no solo que algo cambio.
      */}
      <p aria-live="polite" className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">
          {formatearDiaLargo(dia)}
        </span>
        {' · '}
        {totalDeCitas === 0
          ? 'sin citas'
          : `${totalDeCitas} ${totalDeCitas === 1 ? 'cita' : 'citas'}`}
      </p>
    </div>
  );
}
