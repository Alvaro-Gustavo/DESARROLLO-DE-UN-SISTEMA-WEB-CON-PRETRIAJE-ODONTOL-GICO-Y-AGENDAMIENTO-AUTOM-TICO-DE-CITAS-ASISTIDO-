'use client';

import { motion } from 'motion/react';

import { formatearDuracion, formatearImporte, sumarImportes } from '@/lib/formato';
import type { TratamientoEnPantalla } from '@/lib/query/use-catalogo';

/**
 * Resumen vivo del catalogo.
 *
 * Se recalcula con cada cambio, incluido el optimista: al retirar un
 * tratamiento, el conteo y el valor bajan en el mismo instante en que la tarjeta
 * se apaga. Es la comprobacion mas visible de que la actualizacion optimista no
 * se queda en la tarjeta que se toco.
 *
 * EL VALOR NO SE CALCULA CON `number`. `sumarImportes` opera en centavos enteros
 * con BigInt, que es la misma tecnica del backend. Sumar veinte precios en coma
 * flotante produce un total que no cuadra con sus lineas por unos centavos que
 * despues nadie sabe explicar.
 */

interface Props {
  readonly tratamientos: readonly TratamientoEnPantalla[];
}

export function ResumenCatalogo({ tratamientos }: Props) {
  const enOferta = tratamientos.filter((tratamiento) => tratamiento.activo);

  const valorEnOferta = sumarImportes(
    enOferta.map((tratamiento) => tratamiento.precioBase),
  );

  const duracionMedia =
    enOferta.length === 0
      ? 0
      : Math.round(
          enOferta.reduce((total, t) => total + t.duracionMinutos, 0) /
            enOferta.length,
        );

  const metricas: readonly { etiqueta: string; valor: string; detalle: string }[] =
    [
      {
        etiqueta: 'En oferta',
        valor: String(enOferta.length),
        detalle: `de ${tratamientos.length} en el catalogo`,
      },
      {
        etiqueta: 'Valor de la oferta',
        valor: formatearImporte(valorEnOferta),
        detalle: 'suma de los precios ofertables',
      },
      {
        etiqueta: 'Duracion media',
        valor: enOferta.length === 0 ? '—' : formatearDuracion(duracionMedia),
        detalle: 'por sesion ofertable',
      },
    ];

  return (
    <dl className="grid gap-3 sm:grid-cols-3">
      {metricas.map((metrica) => (
        <div
          key={metrica.etiqueta}
          className="rounded-xl border border-border bg-card px-4 py-3"
        >
          <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {metrica.etiqueta}
          </dt>
          {/*
            `key` en el valor fuerza el remontaje cuando cambia, y con el la
            animacion: el numero se mueve al cambiar, que es como se nota que la
            cifra es en vivo y no una foto.
          */}
          <motion.dd
            key={metrica.valor}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className="mt-1 text-xl font-semibold tabular-nums text-card-foreground"
          >
            {metrica.valor}
          </motion.dd>
          <p className="text-xs text-muted-foreground">{metrica.detalle}</p>
        </div>
      ))}
    </dl>
  );
}
