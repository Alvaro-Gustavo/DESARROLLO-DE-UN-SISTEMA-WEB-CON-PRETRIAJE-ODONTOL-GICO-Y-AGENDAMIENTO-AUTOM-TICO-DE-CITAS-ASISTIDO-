'use client';

import { motion } from 'motion/react';
import { ClockIcon, PencilIcon, SparklesIcon } from 'lucide-react';
import Image from 'next/image';
import { useId } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { formatearDuracion, formatearImporte } from '@/lib/formato';
import {
  esProvisional,
  type TratamientoEnPantalla,
} from '@/lib/query/use-catalogo';

/**
 * Una linea del catalogo.
 *
 * Lo unico verdaderamente delicado de esta tarjeta es el interruptor: NO borra,
 * desactiva. La baja del catalogo es logica porque citas y presupuestos ya
 * emitidos apuntan al tratamiento con `ON DELETE RESTRICT`; un borrado fisico
 * funcionaria solo con los tratamientos que nadie ha usado nunca, es decir,
 * justo con los que no importan.
 */

interface Props {
  readonly tratamiento: TratamientoEnPantalla;
  readonly onEditar: (tratamiento: TratamientoEnPantalla) => void;
  readonly onCambiarOferta: (
    tratamiento: TratamientoEnPantalla,
    activo: boolean,
  ) => void;
}

export function TarjetaTratamiento({
  tratamiento,
  onEditar,
  onCambiarOferta,
}: Props) {
  const idInterruptor = useId();
  const idTitulo = useId();

  // Mientras el alta no tiene id real del servidor, no se puede hacer PATCH
  // sobre ella: la ruta no existiria todavia. Se bloquean sus acciones durante
  // ese instante en vez de dejar pulsar un boton que fallara con un 404.
  const sinConfirmar = esProvisional(tratamiento.id);

  return (
    <motion.li
      /*
        `layout` es lo que hace que al filtrar o al retirar un tratamiento las
        tarjetas se RECOLOQUEN en vez de saltar. No es adorno: el salto obliga a
        volver a buscar con la vista donde estaba cada cosa.
      */
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      aria-labelledby={idTitulo}
      className={`relative flex flex-col overflow-hidden rounded-2xl border bg-card shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${
        tratamiento.activo
          ? 'border-border'
          : 'border-dashed border-border bg-muted/40'
      }`}
    >
      {/*
        PORTADA ARRIBA, a sangre. Sin foto se pinta un degradado de la marca con
        un icono, no un hueco gris: la rejilla conserva el mismo ritmo y la
        tarjeta no parece rota. La imagen es decorativa respecto al nombre, que
        ya esta en el titulo; por eso el `alt` la describe sin repetirlo como
        unica informacion.
      */}
      <div className="relative aspect-[16/9] w-full bg-emerald-50">
        {tratamiento.imagenUrl !== null ? (
          <Image
            src={tratamiento.imagenUrl}
            alt={`Portada de ${tratamiento.nombre}`}
            fill
            /*
              `unoptimized`: la ruta la sirve el backend por el proxy, no el
              optimizador de Next. Mismo criterio que las tarjetas del portal.
            */
            unoptimized
            sizes="(min-width: 1024px) 30vw, (min-width: 640px) 45vw, 90vw"
            className={`object-cover ${tratamiento.activo ? '' : 'grayscale'}`}
          />
        ) : (
          <div
            aria-hidden="true"
            className="grid h-full place-items-center bg-linear-to-br from-emerald-100 via-teal-50 to-sky-100"
          >
            <SparklesIcon className="size-8 text-emerald-700/60" />
          </div>
        )}
      </div>

      <div className="flex grow flex-col p-5">
        <div className="flex items-start justify-between gap-3">
          <h3
            id={idTitulo}
            className={`text-base leading-tight font-semibold ${
              tratamiento.activo
                ? 'text-card-foreground'
                : 'text-muted-foreground'
            }`}
          >
            {tratamiento.nombre}
          </h3>

          {/*
          El estado NO se comunica solo por color: lleva su propia etiqueta de
          texto. Un usuario con daltonismo no distingue el gris del resto
          (WCAG 2.2, criterio 1.4.1 "El color no es el unico medio").
        */}
          <Badge variant={tratamiento.activo ? 'default' : 'secondary'}>
            {tratamiento.activo ? 'En oferta' : 'Retirado'}
          </Badge>
        </div>

        <p
          className={`mt-3 text-2xl font-semibold tabular-nums ${
            tratamiento.activo
              ? 'text-card-foreground'
              : 'text-muted-foreground'
          }`}
        >
          {/* Siempre por `formatearImporte`: opera sobre el texto, nunca sobre Number. */}
          {formatearImporte(tratamiento.precioBase)}
        </p>

        <p className="mt-1 mb-5 flex items-center gap-1.5 text-sm text-muted-foreground">
          <ClockIcon aria-hidden="true" className="size-4" />
          {formatearDuracion(tratamiento.duracionMinutos)}
        </p>

        <div className="mt-auto flex items-center justify-between border-t border-border pt-4">
          <div className="flex items-center gap-2">
            <Switch
              id={idInterruptor}
              checked={tratamiento.activo}
              disabled={sinConfirmar}
              onCheckedChange={(activo) => onCambiarOferta(tratamiento, activo)}
            />
            <label
              htmlFor={idInterruptor}
              className="cursor-pointer text-sm text-muted-foreground select-none"
            >
              Ofertable
            </label>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={sinConfirmar}
            onClick={() => onEditar(tratamiento)}
          >
            <PencilIcon aria-hidden="true" />
            {/* El icono solo no basta para un lector de pantalla ni para un raton
              tembloroso: el nombre va en el texto, oculto en pantallas chicas. */}
            <span className="sr-only sm:not-sr-only">Editar</span>
          </Button>
        </div>
      </div>

      {/*
        Marca de "guardando". La tarjeta ya muestra el valor nuevo —esa es la
        actualizacion optimista— y esto dice que todavia no esta confirmado. Sin
        la señal, un fallo posterior revertiria algo que la persona dio por hecho.
      */}
      {tratamiento.pendiente === true && (
        <span
          className="absolute top-2 right-2 flex items-center gap-1.5 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-primary shadow-sm"
          role="status"
        >
          <span
            aria-hidden="true"
            className="size-1.5 animate-pulse rounded-full bg-primary"
          />
          Guardando
        </span>
      )}
    </motion.li>
  );
}
