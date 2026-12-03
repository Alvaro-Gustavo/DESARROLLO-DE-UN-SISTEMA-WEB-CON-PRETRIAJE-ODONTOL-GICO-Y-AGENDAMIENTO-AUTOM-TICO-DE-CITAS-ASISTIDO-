'use client';

import Image from 'next/image';
import { useState } from 'react';

import { TarjetaDeServicio } from './tarjeta-de-servicio';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useVitrinaDelPortal } from '@/lib/query/use-portal';
import type { ServicioPortalRespuesta } from '@/types/api';

/**
 * Las tarjetas de servicios que recepcion publica desde el panel, con su modal.
 *
 * SUSTITUYE A LA REJILLA FIJA cuando hay contenido publicado, y no se suma a
 * ella: dos secciones de «servicios» en la misma portada obligarian al visitante
 * a entender por que hay dos listas de lo mismo. Mientras el panel este vacio, la
 * portada se ve exactamente como antes — ver `SeccionServicios`, que decide cual
 * de las dos pintar.
 *
 * ESE REPLIEGUE ES LO QUE HACE SEGURO DESPLEGAR ESTO. Si la API fallara, o si
 * nadie hubiera publicado todavia, la portada no queda con un hueco ni con un
 * mensaje de error: muestra las cuatro especialidades de siempre. Una pagina
 * publica que depende de una tabla recien creada para no verse roto es una
 * pagina que se rompe el primer dia.
 *
 * EL MODAL LLEVA LA DESCRIPCION LARGA Y LA IMAGEN A TAMANO COMPLETO. La tarjeta
 * es el gancho —titulo, dos frases, foto recortada— y el modal es el contenido.
 * La division viene del modelo: son dos columnas distintas, `descripcion_corta`
 * (280 caracteres, para que la tarjeta no se rompa) y `descripcion_larga` (TEXT,
 * porque el modal crece y hace scroll).
 */

export function ServiciosPublicados({
  children,
}: {
  /** Lo que se pinta si no hay contenido publicado: la rejilla de siempre. */
  readonly children: React.ReactNode;
}) {
  const vitrina = useVitrinaDelPortal();
  const [abierto, setAbierto] = useState<ServicioPortalRespuesta | null>(null);

  /*
    MIENTRAS CARGA, SE PINTA EL CONTENIDO DE SIEMPRE, no un esqueleto.

    Es una portada: un parpadeo de cajas grises donde deberia estar la oferta de
    la clinica se ve peor que mostrar las especialidades fijas durante 200 ms y
    sustituirlas. Y si la peticion falla, el visitante nunca sabe que habia otra
    cosa.
  */
  const servicios = vitrina.data ?? [];

  if (servicios.length === 0) {
    return <>{children}</>;
  }

  return (
    <>
      <ul className="mt-14 grid list-none gap-6 p-0 sm:grid-cols-2 lg:grid-cols-3">
        {servicios.map((servicio) => (
          <li key={servicio.id}>
            <TarjetaDeServicio
              titulo={servicio.titulo}
              descripcionCorta={servicio.descripcionCorta}
              descripcionLarga={servicio.descripcionLarga}
              imagenUrl={servicio.imagenUrl}
              onAbrir={() => setAbierto(servicio)}
            />
          </li>
        ))}
      </ul>

      {/*
        UN SOLO DIALOGO PARA TODAS LAS TARJETAS, controlado por estado, en vez de
        un `Dialog` por tarjeta con su `DialogTrigger`. Con diez servicios, la
        version con trigger montaria diez portales y diez overlays en el arbol
        aunque ninguno estuviera abierto. Asi solo existe el que se abre.
      */}
      <Dialog
        open={abierto !== null}
        onOpenChange={(valor) => {
          if (!valor) setAbierto(null);
        }}
      >
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
          {abierto !== null && (
            <>
              <DialogHeader>
                <DialogTitle className="text-xl text-gray-900">
                  {abierto.titulo}
                </DialogTitle>
                <DialogDescription className="text-gray-600">
                  {abierto.descripcionCorta}
                </DialogDescription>
              </DialogHeader>

              {abierto.imagenUrl !== null && (
                <Image
                  src={abierto.imagenUrl}
                  alt=""
                  width={1200}
                  height={750}
                  unoptimized
                  sizes="(min-width: 640px) 640px, 100vw"
                  /*
                    `h-auto` CON `width`/`height`: la imagen se muestra entera, sin
                    recortar. Es la diferencia con la tarjeta, que usa `object-cover`
                    para encajar en la rejilla. En el modal no hay rejilla que
                    respetar, y recortar aqui ocultaria justo lo que el visitante
                    abrio para ver.
                  */
                  className="h-auto w-full rounded-xl object-contain"
                />
              )}

              {/*
                `whitespace-pre-line` CONSERVA LOS SALTOS DE LINEA que recepcion
                escribio en el textarea. Sin esto, un texto con parrafos se
                pintaria como un unico bloque continuo y el trabajo de redaccion
                se perderia al publicar.
              */}
              <p className="whitespace-pre-line text-sm leading-relaxed text-gray-700">
                {abierto.descripcionLarga}
              </p>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
