'use client';

import { ImagePlus } from 'lucide-react';
import { useRef, useState } from 'react';

import { FormularioDeServicio } from './formulario-de-servicio';
import { TarjetaDeAdministracion } from './tarjeta-de-administracion';
import type { CambioDeImagen } from '@/lib/portal/guardar-servicio';
import { usePerfilActual } from '@/lib/query/use-clinico';
import {
  useActualizarServicio,
  useEliminarServicio,
  useGuardarServicio,
  useServiciosDelPanel,
} from '@/lib/query/use-portal';
import type { GuardarServicioPortal, ServicioPortalRespuesta } from '@/types/api';

/**
 * Muro de recepcion para administrar el contenido del portal (mini-CMS).
 *
 * LA SEPARACION ENTRE CONTENIDO Y DISENO ES EL REQUISITO, y se cumple por
 * omision: el editor pide titulo, dos descripciones, una imagen y un orden. NO
 * ofrece color, tipografia, tamano ni plantilla. Quien escribe decide QUE se
 * dice; la tarjeta del portal decide COMO se ve — y la vista previa del editor es
 * esa misma tarjeta.
 *
 * LA COMPROBACION DE ROL DE ESTA PANTALLA NO ES EL CONTROL DE ACCESO. El control
 * lo hace el backend: `GET /servicios-portal/admin` responde 403 a cualquier otro
 * rol, y las escrituras tambien. Ocultar la pantalla aqui evita ofrecer botones
 * que siempre fallarian — es cortesia, no seguridad.
 */

const ROLES_QUE_GESTIONAN = ['SUPERADMIN', 'RECEPCIONISTA'];

export function GestorDeServicios() {
  const perfil = usePerfilActual();
  const puedeGestionar =
    perfil.data !== undefined && ROLES_QUE_GESTIONAN.includes(perfil.data.rol);

  const servicios = useServiciosDelPanel(puedeGestionar);
  const guardarConImagen = useGuardarServicio();
  const actualizar = useActualizarServicio();
  const eliminar = useEliminarServicio();

  const [editando, setEditando] = useState<ServicioPortalRespuesta | null>(null);
  const [creando, setCreando] = useState(false);
  /*
    LA CLAVE DEL EDITOR ES UNA SESION, no el `id` del servicio. Si un alta con
    imagen se guarda a medias, el servicio ya existe y el editor pasa a editarlo
    —ver `alGuardar`—; con la clave en el `id`, ese cambio remontaria el
    formulario y recepcion perderia la imagen que eligio, justo la que tiene que
    reintentar.
  */
  const [sesion, setSesion] = useState(0);

  /*
    Referencia al editor para desplazarse hasta el al pulsar «Editar» en una
    tarjeta de abajo. Con diez servicios en el muro, el editor queda fuera de
    pantalla y el usuario pulsaria editar sin ver que algo cambio.
  */
  const zonaDelEditor = useRef<HTMLDivElement>(null);

  function abrir(servicio: ServicioPortalRespuesta | null): void {
    setEditando(servicio);
    setCreando(servicio === null);
    setSesion((n) => n + 1);
    zonaDelEditor.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function cerrarEditor(): void {
    setEditando(null);
    setCreando(false);
  }

  async function alGuardar(
    datos: GuardarServicioPortal,
    imagen: CambioDeImagen,
  ): Promise<void> {
    const resultado = await guardarConImagen
      .mutateAsync({ id: editando?.id ?? null, datos, imagen })
      // El aviso ya lo dio el hook; el editor sigue abierto con lo escrito.
      .catch(() => null);

    if (resultado === null) {
      return;
    }

    if (resultado.estado === 'completo') {
      cerrarEditor();
      return;
    }

    // Guardado a medias: el servicio existe. A partir de aqui se EDITA, para que
    // el reintento no cree una segunda tarjeta.
    setEditando(resultado.servicio);
    setCreando(false);
  }

  if (perfil.isPending) {
    return (
      <output aria-live="polite" className="block text-sm text-gray-600">
        Cargando su sesion...
      </output>
    );
  }

  if (!puedeGestionar) {
    return (
      <p role="alert" className="text-sm text-red-700">
        Esta seccion es exclusiva del personal de recepcion.
      </p>
    );
  }

  const lista = servicios.data ?? [];
  const publicados = lista.filter((s) => s.activo).length;
  const editorAbierto = creando || editando !== null;

  return (
    <section className="mx-auto max-w-6xl">
      <header>
        <h1 className="text-xl font-semibold text-gray-900">Contenido del portal</h1>
        <p className="mt-1 max-w-2xl text-sm text-gray-600">
          Esto es lo que ven los visitantes en la pagina de inicio. Escriba el
          texto y elija una foto; el diseno de las tarjetas lo aplica el portal.
        </p>
      </header>

      <div ref={zonaDelEditor} className="scroll-mt-6">
        {editorAbierto ? (
          <FormularioDeServicio
            key={sesion}
            inicial={editando}
            guardando={guardarConImagen.isPending}
            onGuardar={alGuardar}
            onCancelar={cerrarEditor}
          />
        ) : (
          /*
            LA INVITACION A PUBLICAR VA ARRIBA DEL MURO, como el «¿Que estas
            pensando?» de una red social: es la accion mas frecuente de la
            pantalla y se lee antes que la lista. Es un `<button>` con aspecto de
            campo de texto, no un campo de verdad: escribir ahi no tendria donde ir.
          */
          <button
            type="button"
            onClick={() => abrir(null)}
            className="group mt-6 flex w-full items-center gap-3 rounded-2xl border border-gray-200 bg-white p-3 text-left shadow-sm transition hover:border-emerald-200 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
          >
            <span
              aria-hidden="true"
              className="grid size-10 shrink-0 place-items-center rounded-full bg-emerald-700 text-white"
            >
              <ImagePlus className="size-5" />
            </span>
            <span className="grow rounded-full bg-gray-100 px-4 py-2.5 text-sm text-gray-600 transition group-hover:bg-emerald-50">
              ¿Que nuevo servicio o contenido desea publicar?
            </span>
          </button>
        )}
      </div>

      {servicios.isPending ? (
        <p className="mt-8 text-sm text-gray-600">Cargando servicios...</p>
      ) : servicios.isError ? (
        <p role="alert" className="mt-8 text-sm text-red-700">
          No se pudo cargar el contenido del portal.
        </p>
      ) : lista.length === 0 ? (
        <p className="mt-8 rounded-2xl border border-dashed border-gray-300 bg-white p-6 text-center text-sm text-gray-600">
          Todavia no hay servicios publicados. Mientras no haya ninguno, la pagina
          de inicio muestra sus especialidades de siempre.
        </p>
      ) : (
        <>
          <p className="mt-8 text-xs text-gray-600">
            {lista.length} en total · {publicados} visible
            {publicados === 1 ? '' : 's'} en el portal
          </p>

          <ul className="mt-3 grid list-none gap-5 p-0 sm:grid-cols-2 xl:grid-cols-3">
            {lista.map((servicio) => (
              <li key={servicio.id}>
                <TarjetaDeAdministracion
                  servicio={servicio}
                  ocupado={
                    guardarConImagen.isPending ||
                    actualizar.isPending ||
                    eliminar.isPending
                  }
                  onEditar={() => abrir(servicio)}
                  onPublicar={(activo) =>
                    actualizar.mutate({ id: servicio.id, cambios: { activo } })
                  }
                  onEliminar={() => {
                    // Borrar el que se esta editando dejaria el editor apuntando
                    // a una fila que ya no existe.
                    if (editando?.id === servicio.id) cerrarEditor();
                    eliminar.mutate(servicio.id);
                  }}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
