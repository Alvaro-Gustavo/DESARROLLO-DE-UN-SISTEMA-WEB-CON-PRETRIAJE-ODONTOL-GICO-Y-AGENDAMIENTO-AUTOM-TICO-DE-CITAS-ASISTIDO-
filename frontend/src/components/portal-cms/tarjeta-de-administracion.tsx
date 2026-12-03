'use client';

import Image from 'next/image';
import { useId, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import type { ServicioPortalRespuesta } from '@/types/api';

/**
 * Un servicio en el muro de recepcion.
 *
 * MUESTRA LA IMAGEN TAL COMO SE VERA, no un nombre de archivo. Es lo unico que
 * permite a recepcion darse cuenta de que subio la foto girada o recortada, y el
 * portal es publico — ese error lo ve todo el mundo antes que ella.
 *
 * PUBLICAR ES UN INTERRUPTOR, no un boton, porque es un estado y no una accion:
 * se ve de un vistazo que tarjetas estan en el portal sin leer etiquetas. La
 * imagen ya no se cambia desde aqui: se hace en el editor, donde se ve en la
 * vista previa antes de guardarla.
 *
 * ELIMINAR NO ES PROMINENTE, y pide confirmacion. Es la unica accion
 * irreversible —se lleva la fila y su archivo— y el interruptor, que la conserva,
 * resuelve el 90 % de los casos.
 */

interface Props {
  readonly servicio: ServicioPortalRespuesta;
  readonly ocupado: boolean;
  readonly onEditar: () => void;
  readonly onPublicar: (activo: boolean) => void;
  readonly onEliminar: () => void;
}

export function TarjetaDeAdministracion({
  servicio,
  ocupado,
  onEditar,
  onPublicar,
  onEliminar,
}: Props) {
  const idDelInterruptor = useId();
  /*
    LA CONFIRMACION DE BORRADO ES ESTADO LOCAL, no un `window.confirm`. El dialogo
    nativo no se puede estilar, bloquea el hilo y en algunos navegadores se puede
    silenciar — de modo que un usuario que marcara «no volver a mostrar» borraria
    sin confirmacion alguna.
  */
  const [confirmandoBorrado, setConfirmandoBorrado] = useState(false);

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm transition hover:shadow-md">
      <div className="relative aspect-[16/10] w-full bg-emerald-50">
        {servicio.imagenUrl !== null ? (
          /*
            `unoptimized` porque la ruta la sirve el backend por el proxy de
            Next, no el optimizador de imagenes: sin esto, Next intentaria
            procesar una URL que no conoce y la tarjeta quedaria en blanco.
          */
          <Image
            src={servicio.imagenUrl}
            alt={`Imagen del servicio ${servicio.titulo}`}
            fill
            unoptimized
            sizes="(min-width: 1280px) 25vw, (min-width: 640px) 45vw, 90vw"
            className="object-cover"
          />
        ) : (
          <p className="grid h-full place-items-center bg-linear-to-br from-[#dcf7eb] to-[#a8e6cf] px-4 text-center text-xs text-emerald-900">
            Sin imagen
          </p>
        )}

        {!servicio.activo && (
          <span className="absolute top-3 left-3">
            <Badge variant="secondary">Borrador</Badge>
          </span>
        )}
      </div>

      <div className="flex grow flex-col p-4">
        <div className="flex items-baseline justify-between gap-2">
          {/* `title` devuelve el titulo completo que `truncate` recorta. */}
          <h3 className="truncate font-semibold text-gray-900" title={servicio.titulo}>
            {servicio.titulo}
          </h3>
          <span className="shrink-0 text-xs text-gray-500">pos. {servicio.orden}</span>
        </div>

        <p className="mt-1 line-clamp-2 text-sm text-gray-600">
          {servicio.descripcionCorta}
        </p>

        <div className="mt-auto flex items-center justify-between gap-3 border-t border-gray-100 pt-3">
          <div className="flex items-center gap-2">
            <Switch
              id={idDelInterruptor}
              checked={servicio.activo}
              onCheckedChange={onPublicar}
              disabled={ocupado}
              className="data-checked:bg-emerald-700"
            />
            <label htmlFor={idDelInterruptor} className="cursor-pointer text-xs text-gray-700">
              Visible en el portal
            </label>
          </div>

          <Button type="button" variant="outline" size="sm" onClick={onEditar} disabled={ocupado}>
            Editar
          </Button>
        </div>

        <div className="mt-2 flex min-h-7 items-center justify-end gap-2">
          {confirmandoBorrado ? (
            <>
              <span className="text-xs text-gray-700">¿Eliminar del todo?</span>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => {
                  setConfirmandoBorrado(false);
                  onEliminar();
                }}
                disabled={ocupado}
              >
                Si, eliminar
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfirmandoBorrado(false)}
              >
                No
              </Button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmandoBorrado(true)}
              disabled={ocupado}
              className="text-xs text-red-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:opacity-50"
            >
              Eliminar
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
