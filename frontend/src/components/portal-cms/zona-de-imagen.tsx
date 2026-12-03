'use client';

import Image from 'next/image';
import { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  TIPOS_ACEPTADOS,
  problemaConElArchivo,
} from '@/lib/validacion/servicio-portal';

/**
 * Zona para arrastrar o elegir la imagen de un servicio, dentro del formulario.
 *
 * SIN LIBRERIA: arrastrar y soltar son cuatro eventos del DOM, y `react-dropzone`
 * habria anadido una dependencia para lo mismo. Lo que una libreria si resuelve y
 * aqui se hace a mano es la accesibilidad, y por eso la zona entera es un
 * `<button>`: el raton puede arrastrar, pero el teclado tiene que poder abrir el
 * dialogo del sistema igual (WCAG 2.2, criterio 2.1.1).
 *
 * LA IMAGEN SE LEE COMO `data:` URL, no con `URL.createObjectURL`. Una URL de
 * objeto hay que revocarla, y hacerlo bien con el doble montaje de React en
 * desarrollo obliga a un efecto que cree y destruya la URL — o a perderla. Con
 * `FileReader` la vista previa es un texto en el estado: con el tope de 2 MB son
 * unos 2,7 MB de base64 que el recolector libera solo.
 */

/**
 * Solo para la vista previa, NO es la validacion. El tipo que declara el
 * navegador lo pone la extension del archivo y se puede falsear; quien decide es
 * el backend leyendo la firma, y por eso `problemaConElArchivo` no lo comprueba.
 * Aqui se rechaza lo que ni siquiera dice ser una imagen —un PDF soltado por
 * error— porque la vista previa no tendria nada que pintar.
 */
const pareceImagen = (archivo: File): boolean => archivo.type.startsWith('image/');

interface Props {
  /** Lo que se muestra: la imagen nueva elegida o la que el servicio ya tenia. */
  readonly imagenUrl: string | null;
  readonly onElegir: (archivo: File, vistaPrevia: string) => void;
  readonly onQuitar: () => void;
  readonly deshabilitado: boolean;
  /**
   * Texto alternativo de la miniatura. Desde el 2026-10-09 la zona tambien la
   * usa el catalogo de tratamientos, donde «servicio» no es lo que se elige.
   */
  readonly descripcion?: string;
  /** Texto de la zona vacia. El QR de cobro no es «una foto». */
  readonly invitacion?: string;
  /** Formatos y tope; el QR de cobro no es opcional. */
  readonly leyenda?: string;
}

export function ZonaDeImagen({
  imagenUrl,
  onElegir,
  onQuitar,
  deshabilitado,
  descripcion = 'Imagen elegida para el servicio',
  invitacion = 'Arrastre una foto o pulse para elegirla',
  leyenda = 'PNG, JPEG o WebP · hasta 2 MB · opcional',
}: Props) {
  const entrada = useRef<HTMLInputElement>(null);
  const [arrastrando, setArrastrando] = useState(false);
  const [problema, setProblema] = useState<string | null>(null);

  function recibir(archivo: File | null): void {
    const fallo =
      archivo !== null && !pareceImagen(archivo)
        ? 'Ese archivo no es una imagen. Use PNG, JPEG o WebP.'
        : problemaConElArchivo(archivo);

    setProblema(fallo);

    if (fallo !== null || archivo === null) {
      return;
    }

    const lector = new FileReader();
    lector.onload = () => {
      if (typeof lector.result === 'string') {
        onElegir(archivo, lector.result);
      }
    };
    lector.onerror = () => setProblema('No se pudo leer el archivo.');
    lector.readAsDataURL(archivo);
  }

  function alSoltar(evento: React.DragEvent): void {
    evento.preventDefault();
    setArrastrando(false);

    if (!deshabilitado) {
      recibir(evento.dataTransfer.files[0] ?? null);
    }
  }

  return (
    <div>
      <input
        ref={entrada}
        type="file"
        accept={TIPOS_ACEPTADOS}
        className="hidden"
        tabIndex={-1}
        onChange={(evento) => {
          recibir(evento.target.files?.[0] ?? null);
          /*
            SE LIMPIA TRAS CADA INTENTO. Sin esto, elegir el mismo archivo dos
            veces seguidas no dispara `onChange` —el valor no cambio— y el segundo
            intento, tras corregir el archivo en el disco, no haria nada.
          */
          evento.target.value = '';
        }}
      />

      {imagenUrl !== null ? (
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={alSoltar}
          className="flex items-center gap-4 rounded-xl border border-gray-200 bg-white p-3"
        >
          <span className="relative block aspect-[16/10] w-32 shrink-0 overflow-hidden rounded-lg bg-emerald-50">
            <Image
              src={imagenUrl}
              alt={descripcion}
              fill
              unoptimized
              sizes="128px"
              className="object-cover"
            />
          </span>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deshabilitado}
              onClick={() => entrada.current?.click()}
            >
              Cambiar imagen
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={deshabilitado}
              onClick={() => {
                setProblema(null);
                onQuitar();
              }}
            >
              Quitar
            </Button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={deshabilitado}
          onClick={() => entrada.current?.click()}
          onDragEnter={(e) => {
            e.preventDefault();
            setArrastrando(true);
          }}
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={() => setArrastrando(false)}
          onDrop={alSoltar}
          className={`flex w-full flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-6 text-center transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50 ${
            arrastrando
              ? 'border-emerald-600 bg-emerald-50'
              : 'border-gray-300 bg-white hover:border-emerald-300 hover:bg-emerald-50/40'
          }`}
        >
          <span className="text-sm font-medium text-gray-800">
            {arrastrando ? 'Suelte la imagen aqui' : invitacion}
          </span>
          <span className="text-xs text-gray-500">{leyenda}</span>
        </button>
      )}

      {problema !== null && (
        <p role="alert" className="mt-2 text-xs text-red-700">
          {problema}
        </p>
      )}
    </div>
  );
}
