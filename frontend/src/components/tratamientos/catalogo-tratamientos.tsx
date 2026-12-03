'use client';

import { AnimatePresence, motion } from 'motion/react';
import { PlusIcon, RefreshCwIcon } from 'lucide-react';
import { useMemo, useState } from 'react';

import { BarraDeFiltros, type FiltroDeOferta } from './barra-filtros';
import { DialogoTratamiento, type CambioDePortada } from './dialogo-tratamiento';
import { ResumenCatalogo } from './resumen-catalogo';
import { TarjetaTratamiento } from './tarjeta-tratamiento';
import {
  CatalogoCargando,
  CatalogoConError,
  CatalogoVacio,
  SinCoincidencias,
  SinPerfilDeDoctor,
} from './estados';
import { Button } from '@/components/ui/button';
import { TAMANO_PAGINA_MAXIMO } from '@/lib/api/tratamientos';
import { ErrorDeApi, mensajeParaUsuario } from '@/lib/http/errores';
import {
  useActualizarTratamiento,
  useCatalogo,
  useCrearTratamiento,
  useMiPerfilDoctor,
  usePortadaDeTratamiento,
  type TratamientoEnPantalla,
} from '@/lib/query/use-catalogo';
import type { CrearTipoTratamiento, ActualizarTipoTratamiento } from '@/types/api';

/**
 * Catalogo de tratamientos del odontologo autenticado.
 *
 * Compone las piezas y NO decide reglas por su cuenta: la exactitud del dinero
 * vive en `formatearImporte`/`sumarImportes`, la validacion en
 * `lib/validacion/tratamiento`, y la coreografia optimista en `use-catalogo`.
 * Aqui solo queda que se pide, en que orden se muestra y que estado se pinta.
 *
 * DOS LLAMADAS, NO UNA, y el motivo no es evidente: `GET /perfil` devuelve el id
 * del USUARIO, pero `tipos_tratamiento.doctor_id` apunta a la tabla `doctores`.
 * Filtrar el catalogo con el id del usuario devolveria siempre vacio, sin error
 * y sin pista de por que.
 */
export function CatalogoTratamientos() {
  const perfil = useMiPerfilDoctor();
  const doctorId = perfil.data?.id;

  const catalogo = useCatalogo(doctorId);
  const crear = useCrearTratamiento(doctorId);
  const actualizar = useActualizarTratamiento(doctorId);
  const portada = usePortadaDeTratamiento(doctorId);

  const [filtro, setFiltro] = useState<FiltroDeOferta>('todos');
  const [busqueda, setBusqueda] = useState('');
  const [dialogoAbierto, setDialogoAbierto] = useState(false);
  const [enEdicion, setEnEdicion] = useState<TratamientoEnPantalla | undefined>(
    undefined,
  );
  /**
   * Contador de aperturas, usado como `key` del dialogo.
   *
   * Al cambiar la clave, React DESMONTA y vuelve a montar el formulario, que
   * asi nace con los valores correctos sin ningun efecto de sincronizacion. Un
   * contador y no el id del tratamiento: con el id, abrir dos altas seguidas
   * reutilizaria la instancia anterior y la segunda aparecia con lo tecleado en
   * la primera.
   */
  const [aperturasDelDialogo, setAperturasDelDialogo] = useState(0);

  const items: readonly TratamientoEnPantalla[] = useMemo(
    () => catalogo.data?.items ?? [],
    [catalogo.data],
  );

  const conteos = useMemo(
    () => ({
      todos: items.length,
      activos: items.filter((item) => item.activo).length,
      retirados: items.filter((item) => !item.activo).length,
    }),
    [items],
  );

  const visibles = useMemo(() => {
    const termino = busqueda.trim().toLocaleLowerCase('es');

    return items
      .filter((item) => {
        if (filtro === 'activos' && !item.activo) return false;
        if (filtro === 'retirados' && item.activo) return false;
        return (
          termino.length === 0 ||
          item.nombre.toLocaleLowerCase('es').includes(termino)
        );
      })
      .toSorted((a, b) => {
        // Lo ofertable primero: es con lo que se trabaja a diario. Lo retirado
        // no se esconde —hace falta para reactivarlo— pero no estorba arriba.
        if (a.activo !== b.activo) return a.activo ? -1 : 1;
        return a.nombre.localeCompare(b.nombre, 'es');
      });
  }, [items, filtro, busqueda]);

  function abrirAlta() {
    setEnEdicion(undefined);
    setAperturasDelDialogo((veces) => veces + 1);
    setDialogoAbierto(true);
  }

  function abrirEdicion(tratamiento: TratamientoEnPantalla) {
    setEnEdicion(tratamiento);
    setAperturasDelDialogo((veces) => veces + 1);
    setDialogoAbierto(true);
  }

  function manejarCrear(cuerpo: CrearTipoTratamiento, archivo: File | null) {
    // El dialogo se cierra YA. La tarjeta aparece en la lista marcada como
    // pendiente, asi que no hay nada que esperar mirando un boton girando; si
    // el servidor rechaza, la reversion y el aviso ocurren sobre la lista.
    setDialogoAbierto(false);
    crear.mutate(cuerpo, {
      // La portada necesita el id REAL: se sube cuando el alta se confirma. Si
      // el alta falla, no hay nada a lo que ponerle portada.
      onSuccess: (creado) => {
        if (archivo !== null) {
          portada.mutate({ id: creado.id, archivo });
        }
      },
    });
  }

  function manejarActualizar(
    id: string,
    cambios: ActualizarTipoTratamiento,
    cambioDePortada: CambioDePortada,
  ) {
    setDialogoAbierto(false);
    // Cada escritura toca solo lo suyo: el PATCH no lleva la imagen y la subida
    // no lleva el precio, asi que pueden ir en paralelo sin pisarse.
    if (Object.keys(cambios).length > 0) {
      actualizar.mutate({ id, cambios });
    }
    if (cambioDePortada !== undefined) {
      portada.mutate({ id, archivo: cambioDePortada });
    }
  }

  function manejarCambioDeOferta(
    tratamiento: TratamientoEnPantalla,
    activo: boolean,
  ) {
    actualizar.mutate({ id: tratamiento.id, cambios: { activo } });
  }

  // El 404 de `/doctores/mi-perfil` NO es un fallo: es como responde el backend
  // a quien no es odontologo. Se trata aparte del error de verdad.
  if (perfil.error instanceof ErrorDeApi && perfil.error.esNoEncontrado) {
    return <SinPerfilDeDoctor />;
  }

  if (perfil.isPending || catalogo.isPending) {
    return (
      <div className="space-y-6">
        <Encabezado onCrear={abrirAlta} deshabilitado />
        <CatalogoCargando />
      </div>
    );
  }

  if (perfil.isError || catalogo.isError) {
    return (
      <div className="space-y-6">
        <Encabezado onCrear={abrirAlta} deshabilitado />
        <CatalogoConError
          mensaje={mensajeParaUsuario(perfil.error ?? catalogo.error)}
          onReintentar={() => {
            void perfil.refetch();
            void catalogo.refetch();
          }}
        />
      </div>
    );
  }

  const hayMasDeLoQueCabe = (catalogo.data?.total ?? 0) > items.length;

  return (
    <div className="space-y-6">
      <Encabezado
        onCrear={abrirAlta}
        recargando={catalogo.isFetching}
        onRecargar={() => void catalogo.refetch()}
      />

      {items.length === 0 ? (
        <CatalogoVacio onCrear={abrirAlta} />
      ) : (
        <>
          <ResumenCatalogo tratamientos={items} />

          <BarraDeFiltros
            filtro={filtro}
            onCambiarFiltro={setFiltro}
            busqueda={busqueda}
            onCambiarBusqueda={setBusqueda}
            conteos={conteos}
          />

          {/*
            Recuento en region live: al escribir en el buscador, quien usa lector
            de pantalla oye cuantos quedan. Sin esto la busqueda es silenciosa y
            no hay forma de saber si filtro algo.
          */}
          <p aria-live="polite" className="sr-only">
            {visibles.length} tratamientos mostrados de {items.length}.
          </p>

          {visibles.length === 0 ? (
            <SinCoincidencias
              busqueda={busqueda}
              onLimpiar={() => {
                setBusqueda('');
                setFiltro('todos');
              }}
            />
          ) : (
            <motion.ul
              layout
              className="grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3"
            >
              {/*
                `AnimatePresence` existe para la SALIDA: sin el, una tarjeta
                retirada por un filtro desaparece de golpe y no se ve hacia donde
                se fue. `popLayout` deja que las demas se recoloquen mientras la
                que sale se desvanece.
              */}
              <AnimatePresence mode="popLayout" initial={false}>
                {visibles.map((tratamiento) => (
                  <TarjetaTratamiento
                    key={tratamiento.id}
                    tratamiento={tratamiento}
                    onEditar={abrirEdicion}
                    onCambiarOferta={manejarCambioDeOferta}
                  />
                ))}
              </AnimatePresence>
            </motion.ul>
          )}

          {hayMasDeLoQueCabe && (
            <p
              role="status"
              className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground"
            >
              Su catalogo tiene {catalogo.data?.total} tratamientos y esta
              pantalla muestra los primeros {TAMANO_PAGINA_MAXIMO}. La paginacion
              de esta vista esta pendiente; se dice aqui en lugar de mostrar solo
              una parte sin avisar.
            </p>
          )}
        </>
      )}

      <DialogoTratamiento
        key={aperturasDelDialogo}
        abierto={dialogoAbierto}
        onCambioApertura={setDialogoAbierto}
        tratamiento={enEdicion}
        onCrear={manejarCrear}
        onActualizar={manejarActualizar}
        enviando={crear.isPending || actualizar.isPending || portada.isPending}
      />
    </div>
  );
}

function Encabezado({
  onCrear,
  deshabilitado = false,
  recargando = false,
  onRecargar,
}: {
  onCrear: () => void;
  deshabilitado?: boolean;
  recargando?: boolean;
  onRecargar?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">
          Mi catalogo de tratamientos
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Lo que publique aqui es lo que recepcion podra seleccionar al agendar
          una cita y al preparar un presupuesto. Cada odontologo administra el
          suyo.
        </p>
      </div>

      <div className="flex items-center gap-2">
        {onRecargar !== undefined && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRecargar}
            aria-busy={recargando}
          >
            <RefreshCwIcon
              aria-hidden="true"
              className={recargando ? 'animate-spin' : undefined}
            />
            <span className="sr-only sm:not-sr-only">Actualizar</span>
          </Button>
        )}
        <Button type="button" onClick={onCrear} disabled={deshabilitado}>
          <PlusIcon aria-hidden="true" />
          Nuevo tratamiento
        </Button>
      </div>
    </div>
  );
}
