import Image from 'next/image';

/**
 * La tarjeta de un servicio tal como la ve el visitante del portal.
 *
 * COMPARTIDA POR LA PORTADA Y POR LA VISTA PREVIA DEL PANEL DE RECEPCION, y esa
 * es su razon de existir. Una vista previa que copiara el marcado se iria
 * separando de la tarjeta real con cada retoque de la portada, y recepcion
 * acabaria publicando algo distinto de lo que vio. Con un solo componente, «asi
 * se vera» es literalmente verdad.
 *
 * Con `onAbrir` es un `<button>` —la portada la usa para abrir el detalle—; sin
 * el es un `<div>` inerte, que es lo correcto en la vista previa: ahi no hay nada
 * que abrir, y un boton que no hace nada es una trampa para el teclado.
 */

/** Cuantos caracteres de la descripcion larga delatan que hay mas que leer. */
const UMBRAL_PARA_INVITAR_A_LEER = 0;

const CLASES_DE_LA_TARJETA =
  'group flex h-full w-full flex-col overflow-hidden rounded-3xl border border-gray-200 bg-white text-left shadow-sm';

const CLASES_INTERACTIVAS =
  'transition hover:-translate-y-1 hover:border-emerald-200 hover:shadow-xl hover:shadow-emerald-900/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700';

interface Props {
  readonly titulo: string;
  readonly descripcionCorta: string;
  readonly descripcionLarga: string;
  /** Ruta del backend, o una `data:` URL en la vista previa. */
  readonly imagenUrl: string | null;
  readonly onAbrir?: () => void;
}

export function TarjetaDeServicio({
  titulo,
  descripcionCorta,
  descripcionLarga,
  imagenUrl,
  onAbrir,
}: Props) {
  const contenido = (
    <>
      {imagenUrl !== null ? (
        <span className="relative block aspect-[16/10] w-full overflow-hidden bg-emerald-50">
          <Image
            src={imagenUrl}
            /*
              `alt` VACIO A PROPOSITO. La imagen es decorativa: el titulo y la
              descripcion que siguen dicen lo mismo, y un `alt` con el nombre del
              servicio haria que el lector de pantalla lo leyera dos veces
              seguidas (WCAG 2.2, criterio 1.1.1).
            */
            alt=""
            fill
            unoptimized
            sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
            className="object-cover transition duration-300 group-hover:scale-105"
          />
        </span>
      ) : (
        /*
          SIN IMAGEN, UN BLOQUE DE COLOR Y NO UN HUECO. Un servicio puede
          publicarse antes de tener foto —`imagen_url` es nullable— y la tarjeta
          tiene que seguir teniendo la misma forma en la rejilla, o la fila entera
          se desalinea.
        */
        <span
          aria-hidden="true"
          className="block aspect-[16/10] w-full bg-linear-to-br from-[#dcf7eb] to-[#a8e6cf]"
        />
      )}

      <span className="flex grow flex-col p-7">
        <span className="text-lg font-semibold text-gray-900">{titulo}</span>
        <span className="mt-2 text-sm leading-relaxed text-gray-600">
          {descripcionCorta}
        </span>

        {descripcionLarga.length > UMBRAL_PARA_INVITAR_A_LEER && (
          <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-emerald-800">
            Leer mas
            <span aria-hidden="true" className="transition group-hover:translate-x-0.5">
              →
            </span>
          </span>
        )}
      </span>
    </>
  );

  if (onAbrir === undefined) {
    return <div className={CLASES_DE_LA_TARJETA}>{contenido}</div>;
  }

  return (
    /*
      LA TARJETA ENTERA ES UN BOTON, no un `div` con `onClick`. Asi la alcanza el
      tabulador, responde a Enter y a Espacio, y un lector de pantalla la anuncia
      como algo pulsable. Un `div` clicable es invisible para quien no usa raton
      (WCAG 2.2, criterio 2.1.1).
    */
    <button
      type="button"
      onClick={onAbrir}
      aria-haspopup="dialog"
      className={`${CLASES_DE_LA_TARJETA} ${CLASES_INTERACTIVAS}`}
    >
      {contenido}
    </button>
  );
}
