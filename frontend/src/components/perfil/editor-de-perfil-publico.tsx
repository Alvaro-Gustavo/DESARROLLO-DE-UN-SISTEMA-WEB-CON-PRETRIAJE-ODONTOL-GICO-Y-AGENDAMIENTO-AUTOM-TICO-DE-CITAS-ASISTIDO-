'use client';

import { EyeIcon, UserRoundPenIcon } from 'lucide-react';
import { useState } from 'react';

import { TarjetaDeProfesional } from '@/components/equipo/tarjeta-de-profesional';
import {
  CLASES_DE_AREA,
  Contador,
} from '@/components/portal-cms/formulario-de-servicio';
import { ZonaDeImagen } from '@/components/portal-cms/zona-de-imagen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorDeApi } from '@/lib/http/errores';
import type { CambioDeImagen } from '@/lib/portal/guardar-servicio';
import {
  useGuardarMiPerfilPublico,
  useMiPerfilDoctor,
} from '@/lib/query/use-catalogo';
import type { DoctorRespuesta } from '@/types/api';

/**
 * «Mi perfil publico»: el CMS de la tarjeta del odontologo en el directorio.
 *
 * ES EL PATRON DEL CMS DE RECEPCION, pieza a pieza, no una imitacion:
 *
 *   - la MISMA vista dividida (`lg:grid-cols-[minmax(0,1fr)_24rem]`, la vista
 *     previa `sticky` a la derecha y apilada debajo en movil);
 *   - la MISMA zona de imagen (`ZonaDeImagen`), con su vista previa local y sus
 *     limites de 2 MB y PNG/JPEG/WebP;
 *   - el MISMO contador de caracteres y el mismo estilo de area de texto;
 *   - el MISMO orden de guardado: texto primero, foto despues
 *     (`guardarPerfilPublico`, el gemelo probado de `guardarServicio`).
 *
 * LA VISTA PREVIA ES LA TARJETA PUBLICADA: `TarjetaDeProfesional`, el componente
 * que pinta la pagina de inicio, alimentado con lo que se esta escribiendo y con
 * la `data:` URL de la foto recien elegida. No hay un segundo dibujo que pueda
 * desviarse del real.
 */

/** Limites que tambien impone el backend (VARCHAR 120 y 280). */
const NOMBRE_MAXIMO = 120;
const DESCRIPCION_MAXIMA = 280;

/** 'ODONTOLOGIA_GENERAL' -> 'Odontologia general', como la etiqueta del backend. */
export const etiquetaDeEspecialidad = (codigo: string): string => {
  const texto = codigo.replaceAll('_', ' ').toLowerCase();
  return texto.charAt(0).toUpperCase() + texto.slice(1);
};

type ImagenDelFormulario =
  | { readonly tipo: 'conservar' }
  | {
      readonly tipo: 'subir';
      readonly archivo: File;
      readonly vistaPrevia: string;
    }
  | { readonly tipo: 'quitar' };

export function EditorDePerfilPublico() {
  const perfil = useMiPerfilDoctor();

  if (perfil.isPending) {
    return (
      <output aria-live="polite" className="block text-sm text-gray-600">
        Cargando su perfil...
      </output>
    );
  }

  if (perfil.isError) {
    return (
      <p role="alert" className="text-sm text-red-700">
        {perfil.error instanceof ErrorDeApi && perfil.error.esNoEncontrado
          ? 'Su cuenta no tiene perfil profesional dado de alta. Solicitelo a administracion.'
          : 'No se pudo cargar su perfil.'}
      </p>
    );
  }

  /*
    `key` con el perfil guardado: tras guardar, el formulario se remonta con los
    valores que devolvio el servidor —normalizados, sin espacios sobrantes— en vez
    de sincronizarlos con un efecto.
  */
  return (
    <Formulario
      key={`${perfil.data.nombrePublico}|${perfil.data.descripcionCorta}|${perfil.data.fotoUrl}`}
      perfil={perfil.data}
    />
  );
}

function Formulario({ perfil }: { readonly perfil: DoctorRespuesta }) {
  const guardar = useGuardarMiPerfilPublico();

  const [nombre, setNombre] = useState(perfil.nombrePublico ?? '');
  const [descripcion, setDescripcion] = useState(perfil.descripcionCorta ?? '');
  const [imagen, setImagen] = useState<ImagenDelFormulario>({
    tipo: 'conservar',
  });
  const [intentado, setIntentado] = useState(false);

  const errores = [
    ...(nombre.trim().length > NOMBRE_MAXIMO
      ? [`El nombre no puede superar ${NOMBRE_MAXIMO} caracteres.`]
      : []),
    ...(descripcion.trim().length > DESCRIPCION_MAXIMA
      ? [`La descripcion no puede superar ${DESCRIPCION_MAXIMA} caracteres.`]
      : []),
  ];

  const fotoVisible =
    imagen.tipo === 'subir'
      ? imagen.vistaPrevia
      : imagen.tipo === 'quitar'
        ? null
        : perfil.fotoUrl;

  const especialidad = etiquetaDeEspecialidad(perfil.especialidad);

  function enviar(evento: React.FormEvent): void {
    evento.preventDefault();
    setIntentado(true);

    if (errores.length > 0) {
      return;
    }

    const cambioDeImagen: CambioDeImagen =
      imagen.tipo === 'subir'
        ? { tipo: 'subir', archivo: imagen.archivo }
        : imagen;

    guardar.mutate(
      {
        texto: {
          nombrePublico: nombre.trim() === '' ? null : nombre.trim(),
          descripcionCorta:
            descripcion.trim() === '' ? null : descripcion.trim(),
        },
        imagen: cambioDeImagen,
      },
      {
        onSuccess: (resultado) => {
          // Guardado a medias: se conserva la foto elegida para reintentarla.
          if (resultado.estado === 'completo') {
            setImagen({ tipo: 'conservar' });
          }
        },
      },
    );
  }

  return (
    <section className="mx-auto max-w-6xl">
      <header className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="grid size-11 shrink-0 place-items-center rounded-2xl bg-linear-to-br from-emerald-700 to-teal-600 text-white shadow-sm"
        >
          <UserRoundPenIcon className="size-5" />
        </span>
        <div>
          <h1 className="text-xl font-semibold text-gray-900">
            Mi perfil publico
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-gray-600">
            Es la tarjeta con la que se le presenta en «Nuestro equipo», en la
            pagina de inicio. Los pacientes reservan desde ella sus
            tratamientos.
          </p>
        </div>
      </header>

      <form
        onSubmit={enviar}
        noValidate
        className="mt-6 rounded-2xl border border-gray-200 bg-gray-50/60 p-5 lg:p-6"
      >
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_24rem]">
          {/* ─── Columna izquierda: el editor ─── */}
          <div className="grid content-start gap-4">
            <div>
              <div className="flex items-baseline justify-between">
                <Label htmlFor="nombre-publico">
                  Nombre con el que se presenta
                </Label>
                <Contador
                  actual={nombre.trim().length}
                  maximo={NOMBRE_MAXIMO}
                />
              </div>
              <Input
                id="nombre-publico"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Dra. Ana Quiroga"
                className="mt-1 bg-white"
              />
              <p className="mt-1 text-xs text-gray-500">
                Si lo deja vacio, la tarjeta dice «Especialista en{' '}
                {especialidad}».
              </p>
            </div>

            <div>
              <div className="flex items-baseline justify-between">
                <Label htmlFor="descripcion-corta">Descripcion corta</Label>
                <Contador
                  actual={descripcion.trim().length}
                  maximo={DESCRIPCION_MAXIMA}
                />
              </div>
              <textarea
                id="descripcion-corta"
                value={descripcion}
                onChange={(e) => setDescripcion(e.target.value)}
                rows={4}
                placeholder="Su experiencia, su enfoque, en que puede ayudar. Dos o tres frases."
                className={CLASES_DE_AREA}
              />
            </div>

            <div>
              <span className="text-sm font-medium text-gray-900">Foto</span>
              <div className="mt-1">
                <ZonaDeImagen
                  imagenUrl={fotoVisible}
                  descripcion="Foto elegida para su perfil"
                  deshabilitado={guardar.isPending}
                  onElegir={(archivo, vistaPrevia) =>
                    setImagen({ tipo: 'subir', archivo, vistaPrevia })
                  }
                  onQuitar={() =>
                    setImagen(
                      perfil.fotoUrl !== null
                        ? { tipo: 'quitar' }
                        : { tipo: 'conservar' },
                    )
                  }
                />
              </div>
            </div>

            {intentado && errores.length > 0 && (
              <ul
                role="alert"
                className="list-disc space-y-1 pl-5 text-sm text-red-700"
              >
                {errores.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            )}

            <div>
              <Button
                type="submit"
                disabled={guardar.isPending}
                className="bg-emerald-700 text-white hover:bg-emerald-800"
              >
                {guardar.isPending ? 'Guardando...' : 'Guardar perfil'}
              </Button>
            </div>
          </div>

          {/* ─── Columna derecha: la vista previa en vivo ─── */}
          <div className="lg:sticky lg:top-20 lg:self-start">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-gray-600 uppercase">
              <EyeIcon aria-hidden="true" className="size-3.5" />
              Asi le veran en la pagina de inicio
            </p>
            <div aria-live="polite">
              <TarjetaDeProfesional
                nombrePublico={nombre.trim() === '' ? null : nombre.trim()}
                especialidadEtiqueta={especialidad}
                descripcionCorta={
                  descripcion.trim() === '' ? null : descripcion.trim()
                }
                fotoUrl={fotoVisible}
              />
            </div>
          </div>
        </div>
      </form>
    </section>
  );
}
