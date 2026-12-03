import { StethoscopeIcon } from 'lucide-react';
import Image from 'next/image';

/**
 * La tarjeta de un profesional en el directorio «Nuestro equipo».
 *
 * ES EL MISMO COMPONENTE en la pagina de inicio y en la vista previa del CMS del
 * odontologo. Esa es la garantia de la vista previa: no es un dibujo parecido,
 * es la tarjeta que se publica, alimentada con lo que el doctor esta escribiendo.
 *
 * SIN FOTO, INICIALES SOBRE EL DEGRADADO DE LA MARCA, no un avatar gris. SIN
 * NOMBRE, la especialidad: un doctor que aun no redacto su perfil sigue siendo
 * «Especialista en Endodoncia», que es lo que de verdad orienta al paciente.
 */

interface Props {
  readonly nombrePublico: string | null;
  readonly especialidadEtiqueta: string;
  readonly descripcionCorta: string | null;
  readonly fotoUrl: string | null;
  /** Lo que va al pie: el catalogo desplegable en el directorio. */
  readonly children?: React.ReactNode;
}

export function TarjetaDeProfesional({
  nombrePublico,
  especialidadEtiqueta,
  descripcionCorta,
  fotoUrl,
  children,
}: Props) {
  const titulo = nombrePublico ?? `Especialista en ${especialidadEtiqueta}`;
  const iniciales = (nombrePublico ?? especialidadEtiqueta)
    .replace(/^(dra?\.?|lic\.?)\s+/iu, '')
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((parte) => parte[0]?.toUpperCase())
    .join('');

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-3xl border border-emerald-100 bg-white shadow-sm transition hover:shadow-lg">
      <div className="relative aspect-[4/3] w-full bg-linear-to-br from-emerald-600 to-teal-500">
        {fotoUrl !== null ? (
          <Image
            src={fotoUrl}
            alt={`Foto de ${titulo}`}
            fill
            /* La sirve el backend por el proxy; ver la tarjeta del portal. */
            unoptimized
            sizes="(min-width: 1024px) 30vw, (min-width: 640px) 45vw, 90vw"
            className="object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="grid h-full place-items-center text-5xl font-bold tracking-wide text-white/90"
          >
            {iniciales}
          </span>
        )}
        <span className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1 text-xs font-semibold text-emerald-800 shadow-sm">
          <StethoscopeIcon aria-hidden="true" className="size-3.5" />
          {especialidadEtiqueta}
        </span>
      </div>

      <div className="flex grow flex-col p-5">
        <h3 className="text-lg font-semibold text-gray-900">{titulo}</h3>
        <p className="mt-2 grow text-sm leading-relaxed text-gray-600">
          {descripcionCorta ??
            'Pronto encontraras aqui la presentacion de este profesional.'}
        </p>
        {children}
      </div>
    </article>
  );
}
