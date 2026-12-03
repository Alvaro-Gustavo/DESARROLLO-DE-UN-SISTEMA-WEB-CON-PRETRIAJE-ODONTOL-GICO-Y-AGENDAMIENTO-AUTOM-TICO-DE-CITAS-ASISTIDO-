'use client';

import { useState } from 'react';

import { VistaPreviaDeServicio } from './vista-previa-de-servicio';
import { ZonaDeImagen } from './zona-de-imagen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { CambioDeImagen } from '@/lib/portal/guardar-servicio';
import {
  LIMITES_DEL_SERVICIO,
  validarServicio,
} from '@/lib/validacion/servicio-portal';
import type { GuardarServicioPortal, ServicioPortalRespuesta } from '@/types/api';

/**
 * Editor de un servicio del portal: a la izquierda se escribe, a la derecha se ve.
 *
 * SIN UNA SOLA OPCION DE DISENO, que sigue siendo el requisito del CMS. Titulo,
 * dos textos, imagen, orden y si esta publicado. La vista previa existe para que
 * recepcion vea el resultado de esas decisiones, no para darle otras: el aspecto
 * lo fija la tarjeta del portal.
 *
 * LA IMAGEN SE ELIGE AQUI, en el mismo paso que el texto. La subida sigue
 * necesitando un `id`, pero eso ya no es problema de quien escribe: lo resuelve
 * `guardarServicio`, que crea, sube y publica en ese orden.
 *
 * LOS CONTADORES DE CARACTERES NO SON ADORNO. Los limites de la tabla son 120 y
 * 280, y el backend rechaza lo que sobra con un 400 cuyo texto el filtro global
 * sustituye por «Solicitud invalida». Sin el contador, recepcion escribiria un
 * parrafo, pulsaria guardar y recibiria un mensaje que no dice que recortar.
 *
 * LA VALIDACION VIVE FUERA, en `lib/validacion/servicio-portal.ts`, donde es una
 * funcion pura con pruebas.
 */

/**
 * Contador de caracteres de un campo.
 *
 * DECLARADO FUERA DEL COMPONENTE, no dentro del render. Definirlo dentro crea un
 * tipo de componente NUEVO en cada pasada, asi que React desmonta y vuelve a
 * montar el subarbol en cada tecla en vez de actualizarlo —`react-hooks/static-components`
 * lo detecta—.
 */
export function Contador({ actual, maximo }: { readonly actual: number; readonly maximo: number }) {
  return (
    <span
      className={`text-xs ${actual > maximo ? 'font-medium text-red-700' : 'text-gray-500'}`}
    >
      {actual} / {maximo}
    </span>
  );
}

export const CLASES_DE_AREA =
  'mt-1 block w-full resize-y rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700';

/** Lo que el formulario quiere hacer con la imagen, con la vista previa a mano. */
type ImagenDelFormulario =
  | { readonly tipo: 'conservar' }
  | { readonly tipo: 'subir'; readonly archivo: File; readonly vistaPrevia: string }
  | { readonly tipo: 'quitar' };

interface Props {
  /** `null` crea uno nuevo; un servicio lo edita. */
  readonly inicial: ServicioPortalRespuesta | null;
  readonly guardando: boolean;
  readonly onGuardar: (
    datos: GuardarServicioPortal,
    imagen: CambioDeImagen,
  ) => Promise<void>;
  readonly onCancelar: () => void;
}

export function FormularioDeServicio({
  inicial,
  guardando,
  onGuardar,
  onCancelar,
}: Props) {
  const [titulo, setTitulo] = useState(inicial?.titulo ?? '');
  const [corta, setCorta] = useState(inicial?.descripcionCorta ?? '');
  const [larga, setLarga] = useState(inicial?.descripcionLarga ?? '');
  const [orden, setOrden] = useState(String(inicial?.orden ?? 0));
  const [activo, setActivo] = useState(inicial?.activo ?? true);
  const [imagen, setImagen] = useState<ImagenDelFormulario>({ tipo: 'conservar' });
  /*
    Los errores se muestran al INTENTAR guardar, no mientras se escribe. Marcar
    en rojo un titulo vacio en cuanto el campo recibe el foco regana al usuario
    por no haber escrito todavia.
  */
  const [intentado, setIntentado] = useState(false);

  const errores = validarServicio({ titulo, corta, larga, orden });
  const esEdicion = inicial !== null;
  const imagenGuardada = inicial?.imagenUrl ?? null;

  const imagenVisible =
    imagen.tipo === 'subir'
      ? imagen.vistaPrevia
      : imagen.tipo === 'quitar'
        ? null
        : imagenGuardada;

  async function enviar(evento: React.FormEvent): Promise<void> {
    evento.preventDefault();
    setIntentado(true);

    if (errores.length > 0) {
      return;
    }

    await onGuardar(
      {
        titulo: titulo.trim(),
        descripcionCorta: corta.trim(),
        descripcionLarga: larga.trim(),
        orden: Number(orden),
        activo,
      },
      imagen.tipo === 'subir' ? { tipo: 'subir', archivo: imagen.archivo } : imagen,
    );
  }

  return (
    <form
      onSubmit={enviar}
      noValidate
      className="mt-6 rounded-2xl border border-gray-200 bg-gray-50/60 p-5 lg:p-6"
    >
      <h2 className="text-base font-semibold text-gray-900">
        {esEdicion ? `Editar «${inicial.titulo}»` : 'Nuevo servicio'}
      </h2>

      <div className="mt-5 grid gap-8 lg:grid-cols-[minmax(0,1fr)_24rem]">
        {/* ─── Columna izquierda: el editor ─── */}
        <div className="grid content-start gap-4">
          <div>
            <div className="flex items-baseline justify-between">
              <Label htmlFor="titulo">Titulo</Label>
              <Contador actual={titulo.trim().length} maximo={LIMITES_DEL_SERVICIO.TITULO} />
            </div>
            <Input
              id="titulo"
              value={titulo}
              onChange={(e) => setTitulo(e.target.value)}
              placeholder="Ortodoncia"
              className="mt-1 bg-white"
            />
          </div>

          <div>
            <div className="flex items-baseline justify-between">
              <Label htmlFor="corta">Texto de la tarjeta</Label>
              <Contador actual={corta.trim().length} maximo={LIMITES_DEL_SERVICIO.CORTA} />
            </div>
            <textarea
              id="corta"
              value={corta}
              onChange={(e) => setCorta(e.target.value)}
              rows={2}
              placeholder="Una o dos frases. Es lo que se lee sin abrir nada."
              className={CLASES_DE_AREA}
            />
          </div>

          <div>
            <div className="flex items-baseline justify-between">
              <Label htmlFor="larga">Texto completo</Label>
              <Contador actual={larga.trim().length} maximo={LIMITES_DEL_SERVICIO.LARGA} />
            </div>
            {/*
              CUATRO FILAS Y NO SIETE: con la vista previa al lado, el texto largo
              ya se lee entero a la derecha, asi que el campo no necesita ocupar
              media pantalla. `resize-y` deja agrandarlo a quien lo prefiera.
            */}
            <textarea
              id="larga"
              value={larga}
              onChange={(e) => setLarga(e.target.value)}
              rows={4}
              placeholder="Lo que se lee al pulsar la tarjeta: en que consiste, cuanto dura, que esperar."
              className={CLASES_DE_AREA}
            />
          </div>

          <div>
            <span className="text-sm font-medium text-gray-900">Imagen</span>
            <div className="mt-1">
              <ZonaDeImagen
                imagenUrl={imagenVisible}
                deshabilitado={guardando}
                onElegir={(archivo, vistaPrevia) =>
                  setImagen({ tipo: 'subir', archivo, vistaPrevia })
                }
                onQuitar={() =>
                  /*
                    Si el servicio no tenia foto guardada, quitar la recien
                    elegida es volver a «sin cambios», no pedir al servidor que
                    borre algo que no existe.
                  */
                  setImagen(imagenGuardada !== null ? { tipo: 'quitar' } : { tipo: 'conservar' })
                }
              />
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-6">
            <div>
              <Label htmlFor="orden">Posicion</Label>
              <Input
                id="orden"
                type="number"
                min={0}
                max={LIMITES_DEL_SERVICIO.ORDEN}
                value={orden}
                onChange={(e) => setOrden(e.target.value)}
                className="mt-1 w-28 bg-white"
              />
              {/*
                EL EMPATE ES LEGITIMO: `orden` no es unico en la tabla a proposito,
                porque forzarlo convertiria reordenar dos tarjetas en una operacion
                con valores temporales. Con empates, desempata el titulo.
              */}
              <p className="mt-1 text-xs text-gray-500">
                Menor va primero. Si dos coinciden, se ordenan por titulo.
              </p>
            </div>

            <div className="flex items-center gap-3 pb-6">
              <Switch
                id="activo"
                checked={activo}
                onCheckedChange={setActivo}
                className="data-checked:bg-emerald-700"
              />
              <Label htmlFor="activo" className="cursor-pointer">
                {activo ? 'Visible en el portal' : 'Guardado como borrador'}
              </Label>
            </div>
          </div>

          {intentado && errores.length > 0 && (
            <ul role="alert" className="list-disc space-y-1 pl-5 text-sm text-red-700">
              {errores.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          )}

          <div className="flex gap-3">
            <Button
              type="submit"
              disabled={guardando}
              className="bg-emerald-700 text-white hover:bg-emerald-800"
            >
              {guardando
                ? 'Guardando...'
                : esEdicion
                  ? 'Guardar cambios'
                  : activo
                    ? 'Publicar servicio'
                    : 'Guardar borrador'}
            </Button>
            <Button type="button" variant="outline" onClick={onCancelar} disabled={guardando}>
              Cancelar
            </Button>
          </div>
        </div>

        {/*
          ─── Columna derecha: la vista previa ───
          `sticky` para que siga a la vista mientras se baja por el editor. Bajo
          `lg` las columnas se apilan y la vista previa queda debajo: en un movil
          no cabe al lado, y antes que el editor estorbaria.
        */}
        <div className="lg:sticky lg:top-6 lg:self-start">
          <VistaPreviaDeServicio
            titulo={titulo}
            corta={corta}
            larga={larga}
            imagenUrl={imagenVisible}
          />
        </div>
      </div>
    </form>
  );
}
