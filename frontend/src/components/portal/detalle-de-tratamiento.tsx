'use client';

import { CheckIcon, ClockIcon } from 'lucide-react';
import Image from 'next/image';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatearDuracion, formatearImporte } from '@/lib/formato';
import { PORCENTAJE_DE_ADELANTO, adelantoDe } from '@/lib/validacion/reserva';
import type { TipoTratamientoRespuesta } from '@/types/api';

/**
 * «Ver detalles» de un tratamiento en el paso 2 de la reserva.
 *
 * EL MISMO MODAL QUE LA VITRINA DEL PORTAL (`servicios-publicados.tsx`): la
 * imagen entera, sin recortar, y el texto con sus saltos de linea. Lo que anade
 * es el pie: «Seleccionar este tratamiento» elige y cierra, de modo que leer el
 * detalle no obliga a volver a buscar la tarjeta para elegirla.
 *
 * UN SOLO DIALOGO PARA TODO EL CATALOGO, controlado por el padre con el
 * tratamiento abierto (o `null`), por la misma razon que en la vitrina: no
 * montar un portal por tarjeta.
 */

interface Props {
  readonly tratamiento: TipoTratamientoRespuesta | null;
  readonly elegido: boolean;
  readonly onCerrar: () => void;
  readonly onSeleccionar: (tratamiento: TipoTratamientoRespuesta) => void;
}

export function DetalleDeTratamiento({
  tratamiento,
  elegido,
  onCerrar,
  onSeleccionar,
}: Props) {
  const adelanto =
    tratamiento === null ? null : adelantoDe(tratamiento.precioBase);

  return (
    <Dialog
      open={tratamiento !== null}
      onOpenChange={(abierto) => {
        if (!abierto) onCerrar();
      }}
    >
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        {tratamiento !== null && (
          <>
            <DialogHeader>
              <DialogTitle className="text-xl text-gray-900">
                {tratamiento.nombre}
              </DialogTitle>
              <DialogDescription className="flex flex-wrap items-center gap-x-3 gap-y-1 text-gray-600">
                <span className="inline-flex items-center gap-1">
                  <ClockIcon aria-hidden="true" className="size-4" />
                  {formatearDuracion(tratamiento.duracionMinutos)}
                </span>
                <span>{formatearImporte(tratamiento.precioBase)}</span>
                {adelanto !== null && (
                  <span className="font-medium text-gray-800">
                    Adelanto {PORCENTAJE_DE_ADELANTO}%: {formatearImporte(adelanto)}
                  </span>
                )}
              </DialogDescription>
            </DialogHeader>

            {tratamiento.imagenUrl !== null && (
              <Image
                src={tratamiento.imagenUrl}
                alt={`Imagen de ${tratamiento.nombre}`}
                width={1200}
                height={750}
                unoptimized
                sizes="(min-width: 640px) 640px, 100vw"
                className="h-auto w-full rounded-xl object-contain"
              />
            )}

            {tratamiento.descripcion !== null ? (
              <p className="whitespace-pre-line text-sm leading-relaxed text-gray-700">
                {tratamiento.descripcion}
              </p>
            ) : (
              <p className="text-sm text-gray-600">
                El profesional aun no publico una descripcion de este
                tratamiento. Si tiene dudas, consultelo en recepcion o en la
                consulta.
              </p>
            )}

            <DialogFooter>
              <Button
                type="button"
                disabled={elegido}
                onClick={() => {
                  onSeleccionar(tratamiento);
                  onCerrar();
                }}
              >
                {elegido ? (
                  <>
                    <CheckIcon aria-hidden="true" />
                    Tratamiento seleccionado
                  </>
                ) : (
                  'Seleccionar este tratamiento'
                )}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
