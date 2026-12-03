import Image from 'next/image';

import { TarjetaDeServicio } from '@/components/inicio/tarjeta-de-servicio';

/**
 * Lo que el visitante vera, mientras recepcion escribe.
 *
 * LA TARJETA ES LA DE LA PORTADA, no una imitacion: `TarjetaDeServicio` es el
 * mismo componente que pinta `ServiciosPublicados`. El ancho se fija al de una
 * columna de la rejilla publica (tres columnas en `max-w-7xl`, unos 24rem) para
 * que los saltos de linea del titulo caigan donde caeran de verdad.
 *
 * Debajo va lo que se lee al pulsarla —el texto completo— porque es el campo mas
 * largo del formulario y, sin esto, el unico que no tendria vista previa. No es
 * el dialogo real: un `Dialog` abierto dentro del panel taparia el editor.
 */

interface Props {
  readonly titulo: string;
  readonly corta: string;
  readonly larga: string;
  readonly imagenUrl: string | null;
}

export function VistaPreviaDeServicio({ titulo, corta, larga, imagenUrl }: Props) {
  /*
    TEXTO DE EJEMPLO CUANDO EL CAMPO ESTA VACIO, para que la tarjeta conserve su
    forma desde el primer momento. Sin el, la vista previa empezaria como una caja
    vacia y no ensenaria nada hasta escribir.
  */
  const tituloVisible = titulo.trim() || 'Titulo del servicio';
  const cortaVisible =
    corta.trim() || 'Una o dos frases que el visitante lee sin abrir nada.';

  return (
    <div aria-label="Vista previa" role="region">
      <p className="text-xs font-medium tracking-wide text-emerald-800 uppercase">
        Vista previa · asi se vera en el portal
      </p>

      <div className="mt-3 max-w-sm" aria-live="off">
        <TarjetaDeServicio
          titulo={tituloVisible}
          descripcionCorta={cortaVisible}
          descripcionLarga={larga.trim()}
          imagenUrl={imagenUrl}
        />
      </div>

      <div className="mt-5 max-w-sm rounded-2xl border border-gray-200 bg-white p-4">
        <p className="text-xs font-medium text-gray-500">Al pulsar la tarjeta</p>
        <p className="mt-1 font-semibold text-gray-900">{tituloVisible}</p>
        {imagenUrl !== null && (
          <Image
            src={imagenUrl}
            alt=""
            width={1200}
            height={750}
            unoptimized
            sizes="384px"
            className="mt-3 h-auto w-full rounded-xl object-contain"
          />
        )}
        <p className="mt-3 max-h-48 overflow-y-auto text-sm leading-relaxed whitespace-pre-line text-gray-700">
          {larga.trim() || 'Aqui aparecera el texto completo.'}
        </p>
      </div>
    </div>
  );
}
