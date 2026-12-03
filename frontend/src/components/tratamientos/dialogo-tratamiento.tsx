'use client';

import { Loader2Icon } from 'lucide-react';
import { useId, useState } from 'react';

import {
  CLASES_DE_AREA,
  Contador,
} from '@/components/portal-cms/formulario-de-servicio';
import { ZonaDeImagen } from '@/components/portal-cms/zona-de-imagen';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatearImporte } from '@/lib/formato';
import {
  DESCRIPCION_MAXIMA,
  DURACION_MAXIMA_MINUTOS,
  DURACION_MINIMA_MINUTOS,
  NOMBRE_LONGITUD_MAXIMA,
  hayErrores,
  normalizarNombre,
  validarTratamiento,
  type ErroresDelFormulario,
} from '@/lib/validacion/tratamiento';
import type {
  ActualizarTipoTratamiento,
  CrearTipoTratamiento,
  TipoTratamientoRespuesta,
} from '@/types/api';

/**
 * Formulario de alta y de edicion, en un solo dialogo.
 *
 * Son el mismo formulario porque son los mismos tres campos con las mismas
 * reglas; lo unico que cambia es a que endpoint va. Duplicarlo garantizaria que
 * un dia la validacion del alta y la de la edicion dejen de coincidir.
 *
 * El foco, el cierre con Escape y el atrapado dentro del dialogo los aporta
 * Radix: son comportamientos que, implementados a mano, salen mal casi siempre.
 */

/**
 * Que hacer con la portada al guardar: un archivo nuevo, `null` para quitarla,
 * o `undefined` si no se toco.
 *
 * La portada NO viaja en el alta ni en el PATCH: tiene su propio endpoint
 * multipart, y en el alta ademas necesita el id que el servidor aun no ha dado.
 * El catalogo la sube despues, cuando la escritura de los datos se confirma.
 */
export type CambioDePortada = File | null | undefined;

interface Props {
  readonly abierto: boolean;
  readonly onCambioApertura: (abierto: boolean) => void;
  /** Ausente = alta. Presente = edicion de ese tratamiento. */
  readonly tratamiento?: TipoTratamientoRespuesta;
  readonly onCrear: (cuerpo: CrearTipoTratamiento, portada: File | null) => void;
  readonly onActualizar: (
    id: string,
    cambios: ActualizarTipoTratamiento,
    portada: CambioDePortada,
  ) => void;
  readonly enviando: boolean;
}

const VALORES_INICIALES = {
  nombre: '',
  precioBase: '',
  duracionMinutos: '30',
  descripcion: '',
};

/**
 * Valores de partida del formulario, calculados UNA vez al montar.
 *
 * El componente se remonta en cada apertura —el padre le pasa una `key` nueva—
 * y por eso no hace falta ningun `useEffect` que sincronice el estado con las
 * props. Esa era la via obvia y es la mala: un `setState` dentro de un efecto
 * provoca un render en cascada, y React 19 lo señala como tal. Remontar expresa
 * mejor lo que de verdad ocurre: cada apertura es un formulario nuevo.
 */
const valoresDe = (tratamiento?: TipoTratamientoRespuesta) =>
  tratamiento === undefined
    ? VALORES_INICIALES
    : {
        nombre: tratamiento.nombre,
        precioBase: tratamiento.precioBase,
        duracionMinutos: String(tratamiento.duracionMinutos),
        descripcion: tratamiento.descripcion ?? '',
      };

export function DialogoTratamiento({
  abierto,
  onCambioApertura,
  tratamiento,
  onCrear,
  onActualizar,
  enviando,
}: Props) {
  const idNombre = useId();
  const idPrecio = useId();
  const idDuracion = useId();
  const idDescripcion = useId();

  const [valores, setValores] = useState(() => valoresDe(tratamiento));
  const [errores, setErrores] = useState<ErroresDelFormulario>({});
  const [validado, setValidado] = useState(false);
  /*
    La portada elegida en ESTA apertura y si se pidio quitar la que habia. Se
    guarda el archivo para subirlo y su `data:` URL solo para la vista previa.
  */
  const [portadaNueva, setPortadaNueva] = useState<{
    readonly archivo: File;
    readonly vista: string;
  } | null>(null);
  const [portadaQuitada, setPortadaQuitada] = useState(false);

  const esEdicion = tratamiento !== undefined;
  const portadaVisible =
    portadaNueva?.vista ??
    (portadaQuitada ? null : (tratamiento?.imagenUrl ?? null));

  function actualizarCampo(campo: keyof typeof VALORES_INICIALES, valor: string) {
    const siguientes = { ...valores, [campo]: valor };
    setValores(siguientes);

    // Se revalida en vivo SOLO despues del primer envio fallido. Validar desde
    // la primera tecla marcaria en rojo un campo que la persona aun esta
    // escribiendo, que es la forma mas rapida de que deje de leer los avisos.
    if (validado) {
      setErrores(validarTratamiento(siguientes));
    }
  }

  function manejarEnvio() {
    const encontrados = validarTratamiento(valores);
    setErrores(encontrados);
    setValidado(true);

    if (hayErrores(encontrados)) {
      return;
    }

    const nombre = normalizarNombre(valores.nombre);
    const precioBase = valores.precioBase.trim();
    const duracionMinutos = Number(valores.duracionMinutos);
    // Vacia es null: es lo que guarda el backend, y asi se compara sin falsos cambios.
    const descripcion = valores.descripcion.trim() === '' ? null : valores.descripcion.trim();

    if (!esEdicion) {
      onCrear(
        { nombre, precioBase, duracionMinutos, descripcion },
        portadaNueva?.archivo ?? null,
      );
      return;
    }

    // PATCH: se envia SOLO lo que cambio. Mandar los tres campos siempre
    // convertiria esto en un PUT encubierto y pisaria con valores leidos hace
    // rato lo que otro pudiera haber cambiado entretanto.
    const cambios: ActualizarTipoTratamiento = {
      ...(nombre !== tratamiento.nombre ? { nombre } : {}),
      ...(precioBase !== tratamiento.precioBase ? { precioBase } : {}),
      ...(duracionMinutos !== tratamiento.duracionMinutos
        ? { duracionMinutos }
        : {}),
      ...(descripcion !== tratamiento.descripcion ? { descripcion } : {}),
    };

    const portada: CambioDePortada =
      portadaNueva !== null
        ? portadaNueva.archivo
        : portadaQuitada && tratamiento.imagenUrl !== null
          ? null
          : undefined;

    // El backend rechaza un PATCH sin ningun campo (`ActualizacionVaciaError`).
    // Si tampoco cambio la portada, cerrar sin llamar es lo correcto. Si solo
    // cambio la portada, el catalogo no envia el PATCH: solo la subida.
    if (Object.keys(cambios).length === 0 && portada === undefined) {
      onCambioApertura(false);
      return;
    }

    onActualizar(tratamiento.id, cambios, portada);
  }

  const idErrorNombre = `${idNombre}-error`;
  const idErrorPrecio = `${idPrecio}-error`;
  const idAyudaPrecio = `${idPrecio}-ayuda`;
  const idErrorDuracion = `${idDuracion}-error`;
  const idAyudaDuracion = `${idDuracion}-ayuda`;
  const idErrorDescripcion = `${idDescripcion}-error`;

  return (
    <Dialog open={abierto} onOpenChange={onCambioApertura}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {esEdicion ? 'Editar tratamiento' : 'Nuevo tratamiento'}
          </DialogTitle>
          <DialogDescription>
            {esEdicion
              ? 'Los cambios afectan solo a lo que se ofrezca a partir de ahora: las citas y presupuestos ya emitidos conservan el precio y la duracion con los que se crearon.'
              : 'Se anade a su catalogo personal. Los demas odontologos no lo veran en el suyo.'}
          </DialogDescription>
        </DialogHeader>

        {/*
          <form> de verdad con <button type="submit">: se envia con Enter desde
          cualquier campo sin manejadores de teclado propios, que es lo que
          espera quien navega sin raton.
        */}
        <form
          noValidate
          onSubmit={(evento) => {
            evento.preventDefault();
            manejarEnvio();
          }}
          className="space-y-5"
        >
          {/*
            LA MISMA ZONA QUE EL CMS DE RECEPCION, no una copia: arrastrar,
            elegir con teclado, vista previa y los mismos limites (PNG, JPEG o
            WebP, 2 MB). Quien decide de verdad es el backend leyendo la firma.
          */}
          <div className="space-y-2">
            <p className="text-sm font-medium text-foreground">Portada</p>
            <ZonaDeImagen
              imagenUrl={portadaVisible}
              descripcion="Portada elegida para el tratamiento"
              deshabilitado={enviando}
              onElegir={(archivo, vista) => {
                setPortadaNueva({ archivo, vista });
                setPortadaQuitada(false);
              }}
              onQuitar={() => {
                setPortadaNueva(null);
                setPortadaQuitada(true);
              }}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor={idNombre}>Nombre del tratamiento</Label>
            <Input
              id={idNombre}
              value={valores.nombre}
              onChange={(evento) => actualizarCampo('nombre', evento.target.value)}
              maxLength={NOMBRE_LONGITUD_MAXIMA}
              autoComplete="off"
              aria-invalid={errores.nombre !== undefined}
              aria-describedby={
                errores.nombre !== undefined ? idErrorNombre : undefined
              }
              placeholder="Profilaxis dental"
            />
            {errores.nombre !== undefined && (
              <p id={idErrorNombre} role="alert" className="text-sm text-destructive">
                {errores.nombre}
              </p>
            )}
          </div>

          {/*
            LO QUE EL PACIENTE LEE EN «VER DETALLES» al reservar. Mismo textarea
            y mismo contador que el CMS del portal.
          */}
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor={idDescripcion}>Descripcion para el paciente</Label>
              <Contador actual={valores.descripcion.trim().length} maximo={DESCRIPCION_MAXIMA} />
            </div>
            <textarea
              id={idDescripcion}
              rows={4}
              value={valores.descripcion}
              onChange={(evento) => actualizarCampo('descripcion', evento.target.value)}
              className={CLASES_DE_AREA}
              aria-invalid={errores.descripcion !== undefined}
              aria-describedby={
                errores.descripcion !== undefined ? idErrorDescripcion : undefined
              }
              placeholder="En que consiste, cuantas sesiones suele llevar y como prepararse."
            />
            {errores.descripcion !== undefined && (
              <p id={idErrorDescripcion} role="alert" className="text-sm text-destructive">
                {errores.descripcion}
              </p>
            )}
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor={idPrecio}>Precio base</Label>
              <Input
                id={idPrecio}
                /*
                  `inputMode="decimal"` abre el teclado numerico en movil, pero
                  el campo sigue siendo de TEXTO. Un <input type="number"> haria
                  que el navegador interpretara el valor como flotante y
                  devolveria "150" donde se escribio "150.00", perdiendo
                  exactamente la exactitud que el sistema protege de extremo a
                  extremo.
                */
                inputMode="decimal"
                value={valores.precioBase}
                onChange={(evento) =>
                  actualizarCampo('precioBase', evento.target.value)
                }
                autoComplete="off"
                aria-invalid={errores.precioBase !== undefined}
                aria-describedby={
                  errores.precioBase !== undefined
                    ? idErrorPrecio
                    : idAyudaPrecio
                }
                placeholder="150.00"
              />
              {errores.precioBase === undefined ? (
                <p id={idAyudaPrecio} className="text-xs text-muted-foreground">
                  {/^(0|[1-9]\d*)(\.\d{1,2})?$/u.test(valores.precioBase.trim())
                    ? formatearImporte(valores.precioBase.trim())
                    : 'Con punto decimal, por ejemplo 150.00'}
                </p>
              ) : (
                <p
                  id={idErrorPrecio}
                  role="alert"
                  className="text-sm text-destructive"
                >
                  {errores.precioBase}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor={idDuracion}>Duracion (minutos)</Label>
              <Input
                id={idDuracion}
                type="number"
                min={DURACION_MINIMA_MINUTOS}
                max={DURACION_MAXIMA_MINUTOS}
                step={5}
                value={valores.duracionMinutos}
                onChange={(evento) =>
                  actualizarCampo('duracionMinutos', evento.target.value)
                }
                aria-invalid={errores.duracionMinutos !== undefined}
                aria-describedby={
                  errores.duracionMinutos !== undefined
                    ? idErrorDuracion
                    : idAyudaDuracion
                }
              />
              {errores.duracionMinutos === undefined ? (
                <p id={idAyudaDuracion} className="text-xs text-muted-foreground">
                  Entre {DURACION_MINIMA_MINUTOS} y {DURACION_MAXIMA_MINUTOS} min
                </p>
              ) : (
                <p
                  id={idErrorDuracion}
                  role="alert"
                  className="text-sm text-destructive"
                >
                  {errores.duracionMinutos}
                </p>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onCambioApertura(false)}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={enviando} aria-busy={enviando}>
              {enviando && <Loader2Icon aria-hidden="true" className="animate-spin" />}
              {esEdicion ? 'Guardar cambios' : 'Anadir al catalogo'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
