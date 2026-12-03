'use client';

import { Loader2Icon, MicIcon, SquareIcon, XIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';
import {
  DURACION_MAXIMA_SEGUNDOS,
  TAMANO_MAXIMO_BYTES,
  elegirFormatoDeGrabacion,
  formatearDuracion,
} from '@/lib/voz/grabacion';

/**
 * Grabador del dictado clinico por voz.
 *
 * SOLO GRABA. No llama a la API, no conoce el `<textarea>` y no decide que se
 * hace con el texto: entrega un `Blob` a quien lo use. La pagina es la que lo
 * envia a `/transcribir` y vuelca el resultado en el dictado para que el
 * odontologo lo lea y corrija ANTES de estructurarlo. Esa revision intermedia es
 * la razon de que la transcripcion sea un paso aparte, y este componente no
 * tiene por que saber nada de ella.
 *
 * EL MICROFONO SE LIBERA SIEMPRE: al detener, al descartar, al fallar y al
 * desmontar. Un `MediaStream` con pistas vivas mantiene encendido el indicador
 * de grabacion del navegador, y un odontologo que lo ve encendido con la
 * consulta ya terminada tiene motivos para desconfiar del sistema entero.
 *
 * SI EL NAVEGADOR NO PUEDE GRABAR, LO DICE Y NADA MAS. El dictado tecleado sigue
 * funcionando igual: la voz ahorra tecleo, no es requisito para documentar.
 */

type Estado = 'inactivo' | 'pidiendo-permiso' | 'grabando';

interface Props {
  /** Se llama con la grabacion terminada. No se llama si se descarto. */
  readonly onGrabacionLista: (grabacion: Blob) => void;
  /** La pagina esta enviando una grabacion anterior al servidor. */
  readonly transcribiendo: boolean;
}

/*
  Soporte detectado con `useSyncExternalStore` y no con un `useEffect` que haga
  `setState`: el servidor no tiene `navigator`, y calcularlo en el render daria
  un HTML distinto en servidor y cliente. La instantanea del servidor es `false`
  —no se pinta el boton— y el cliente la corrige al hidratar sin un render
  intermedio inconsistente.
*/
const sinSuscripcion = () => () => {};
const puedeGrabarEnCliente = (): boolean =>
  typeof navigator !== 'undefined' &&
  typeof navigator.mediaDevices?.getUserMedia === 'function' &&
  typeof MediaRecorder !== 'undefined';
const puedeGrabarEnServidor = (): boolean => false;

/** Traduce el fallo de `getUserMedia` a algo que el odontologo pueda resolver. */
function mensajeDeFallo(error: unknown): string {
  const nombre = error instanceof DOMException ? error.name : '';

  if (nombre === 'NotAllowedError' || nombre === 'SecurityError') {
    return 'El navegador no tiene permiso para usar el microfono. Habilitelo en la barra de direcciones o escriba el dictado.';
  }
  if (nombre === 'NotFoundError' || nombre === 'OverconstrainedError') {
    return 'No se encontro ningun microfono conectado.';
  }
  if (nombre === 'NotReadableError') {
    return 'El microfono esta en uso por otra aplicacion.';
  }
  return 'No se pudo iniciar la grabacion. Puede escribir el dictado.';
}

export function GrabadorVoz({ onGrabacionLista, transcribiendo }: Props) {
  const puedeGrabar = useSyncExternalStore(
    sinSuscripcion,
    puedeGrabarEnCliente,
    puedeGrabarEnServidor,
  );

  const [estado, setEstado] = useState<Estado>('inactivo');
  const [segundos, setSegundos] = useState(0);
  const [fallo, setFallo] = useState<string | null>(null);

  const grabadora = useRef<MediaRecorder | null>(null);
  const flujo = useRef<MediaStream | null>(null);
  const reloj = useRef<ReturnType<typeof setInterval> | null>(null);
  const descartar = useRef(false);
  // La ultima version del callback, para que `onstop` no use una antigua.
  const entregar = useRef(onGrabacionLista);
  useEffect(() => {
    entregar.current = onGrabacionLista;
  }, [onGrabacionLista]);

  const liberar = useCallback(() => {
    if (reloj.current !== null) {
      clearInterval(reloj.current);
      reloj.current = null;
    }
    flujo.current?.getTracks().forEach((pista) => pista.stop());
    flujo.current = null;
    grabadora.current = null;
  }, []);

  const detener = useCallback(() => {
    const actual = grabadora.current;
    if (actual !== null && actual.state !== 'inactive') {
      actual.stop();
    }
  }, []);

  // Desmontar a mitad de una grabacion la descarta: nadie la esta esperando.
  useEffect(
    () => () => {
      descartar.current = true;
      if (grabadora.current?.state === 'recording') {
        grabadora.current.stop();
      }
      liberar();
    },
    [liberar],
  );

  async function iniciar(): Promise<void> {
    setFallo(null);
    setEstado('pidiendo-permiso');

    let microfono: MediaStream;
    try {
      microfono = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      setFallo(mensajeDeFallo(error));
      setEstado('inactivo');
      return;
    }

    const formato = elegirFormatoDeGrabacion((mime) =>
      MediaRecorder.isTypeSupported(mime),
    );
    const nueva = new MediaRecorder(
      microfono,
      formato === undefined ? undefined : { mimeType: formato },
    );
    const partes: Blob[] = [];

    nueva.ondataavailable = (evento) => {
      if (evento.data.size > 0) partes.push(evento.data);
    };

    nueva.onstop = () => {
      const tipo = nueva.mimeType || formato || 'audio/webm';
      liberar();
      setEstado('inactivo');

      if (descartar.current) {
        descartar.current = false;
        return;
      }

      const grabacion = new Blob(partes, { type: tipo });
      if (grabacion.size === 0) {
        setFallo('La grabacion quedo vacia. Compruebe el microfono e intentelo de nuevo.');
        return;
      }
      if (grabacion.size > TAMANO_MAXIMO_BYTES) {
        setFallo('La grabacion es demasiado grande. Dicte en tramos mas cortos.');
        return;
      }
      entregar.current(grabacion);
    };

    flujo.current = microfono;
    grabadora.current = nueva;
    descartar.current = false;
    setSegundos(0);

    const inicio = Date.now();
    reloj.current = setInterval(() => {
      const transcurridos = (Date.now() - inicio) / 1000;
      setSegundos(transcurridos);
      // Al tope se detiene Y SE ENVIA: ver DURACION_MAXIMA_SEGUNDOS.
      if (transcurridos >= DURACION_MAXIMA_SEGUNDOS) detener();
    }, 250);

    nueva.start();
    setEstado('grabando');
  }

  function cancelar(): void {
    descartar.current = true;
    detener();
  }

  if (!puedeGrabar) {
    return (
      <p className="text-xs text-gray-500">
        Este navegador no permite grabar audio. Escriba el dictado a mano.
      </p>
    );
  }

  const grabando = estado === 'grabando';

  return (
    <div className="flex flex-wrap items-center gap-3">
      {grabando ? (
        <>
          <Button type="button" onClick={detener}>
            <SquareIcon aria-hidden="true" />
            Detener y transcribir
          </Button>
          <Button type="button" variant="ghost" onClick={cancelar}>
            <XIcon aria-hidden="true" />
            Descartar
          </Button>
        </>
      ) : (
        <Button
          type="button"
          variant="outline"
          onClick={() => void iniciar()}
          disabled={estado === 'pidiendo-permiso' || transcribiendo}
        >
          {transcribiendo ? (
            <Loader2Icon className="animate-spin" aria-hidden="true" />
          ) : (
            <MicIcon aria-hidden="true" />
          )}
          {transcribiendo ? 'Transcribiendo…' : 'Dictar por voz'}
        </Button>
      )}

      {/* Region viva: el lector de pantalla anuncia el cambio de estado. */}
      <p role="status" aria-live="polite" className="text-xs text-gray-600">
        {grabando ? (
          <span className="tabular-nums">
            <span
              className="mr-1.5 inline-block size-2 animate-pulse rounded-full bg-red-600 align-middle"
              aria-hidden="true"
            />
            Grabando {formatearDuracion(segundos)} de{' '}
            {formatearDuracion(DURACION_MAXIMA_SEGUNDOS)}
          </span>
        ) : estado === 'pidiendo-permiso' ? (
          'Esperando permiso del microfono…'
        ) : (
          'El audio se envia solo para transcribirse y no se guarda.'
        )}
      </p>

      {fallo !== null ? (
        <p role="alert" className="w-full text-xs text-red-700">
          {fallo}
        </p>
      ) : null}
    </div>
  );
}
