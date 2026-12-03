'use client';

import { Loader2Icon, StethoscopeIcon } from 'lucide-react';
import { useState } from 'react';

import { ResultadoTriaje } from '@/components/asistencia/resultado-triaje';
import { Button } from '@/components/ui/button';
import { useAutotriaje } from '@/lib/query/use-asistencia';
import { mensajeParaUsuario } from '@/lib/http/errores';
import type { TriajeRespuesta } from '@/types/api';

/**
 * Pretriaje virtual del paciente (RF-10, Modulo 6 funcion 1).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * CIERRA EL SEGUNDO DE LOS TRES HUECOS QUE COMPROMETIAN EL TITULO DE LA TESIS
 * ────────────────────────────────────────────────────────────────────────────
 *
 * La auditoria del 2026-10-05 los enuncio asi: «el paciente no puede reservar ni
 * autotriarse». La reserva se cerro en la fase 4. Esto cierra el autotriaje, y
 * hasta hoy era literalmente cierto en los dos extremos: el backend respondia 403
 * al rol PACIENTE y no habia pantalla.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * LO QUE ESTA PANTALLA DICE ANTES DE QUE EL PACIENTE ESCRIBA NADA
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Que **no es un diagnostico**. Es la advertencia mas importante de todo el
 * portal y por eso va ARRIBA, visible antes de usar la herramienta, y no solo
 * debajo del resultado: alguien con dolor que lee «urgencia: ALTA» y se queda ahi
 * no habra visto nunca una nota al pie.
 *
 * Y que **no agenda nada**. La orientacion no reserva una cita; si lo hiciera, el
 * paciente se iria creyendo que tiene hora. La pantalla dirige a la reserva, que
 * esta justo encima en el portal.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * EL RESULTADO VIVE EN EL ESTADO DEL COMPONENTE Y NO SE PUEDE RECUPERAR
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Al contrario que la pantalla de recepcion, aqui no hay forma de volver a pedir
 * la sesion: `GET /triaje/:id` esta cerrado al rol PACIENTE. No es un olvido —
 * ese endpoint no esta acotado al titular y `paciente_id` es anulable, asi que
 * abrirlo seria un IDOR sin filtro posible—. La consecuencia practica es que
 * **si recarga, lo pierde**, y la pantalla se lo advierte en vez de dejar que lo
 * descubra.
 *
 * SE REUTILIZA `ResultadoTriaje`, el mismo componente que ve recepcion. Pintar
 * uno propio habria permitido que las dos vistas divergieran justo en la parte
 * que mas cuidado pide: como se presenta una salida de modelo para que no parezca
 * un diagnostico.
 */

/** Los mismos limites que `ClasificarTriajeDto` en el backend. */
const MIN_DESCRIPCION = 10;
const MAX_DESCRIPCION = 1000;

interface Props {
  readonly onReservar: (sesion: TriajeRespuesta) => void;
  /**
   * Avisa a la pagina de la orientacion recien obtenida, para que la reserva
   * pueda adjuntarla. Sin esto el pretriaje y la reserva eran dos islas.
   */
  readonly onClasificado?: (sesion: TriajeRespuesta) => void;
}

export function Autotriaje({ onClasificado, onReservar }: Props) {
  const [descripcion, setDescripcion] = useState('');
  const [sesion, setSesion] = useState<TriajeRespuesta | null>(null);

  const autotriaje = useAutotriaje();

  const limpia = descripcion.trim();
  const puedeEnviar =
    limpia.length >= MIN_DESCRIPCION && descripcion.length <= MAX_DESCRIPCION;

  function enviar(): void {
    if (!puedeEnviar) {
      return;
    }

    autotriaje.mutate(descripcion, {
      onSuccess: (resultado) => {
        setSesion(resultado);
        onClasificado?.(resultado);
      },
    });
  }

  return (
    <div className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm sm:p-6">
      <header className="mb-3">
        <h2 className="flex items-center gap-2 text-xl font-semibold text-gray-900">
          <StethoscopeIcon aria-hidden="true" className="size-5" />
          Oriente su molestia
        </h2>
        <p className="mt-1 text-sm text-gray-600">
          Describa que le pasa y le diremos con que especialidad conviene
          agendar y con cuanta prioridad.
        </p>
      </header>

      {/*
        LA ADVERTENCIA VA ANTES DE LA HERRAMIENTA, no debajo del resultado. Quien
        llega con dolor lee el titulo, el resultado y poco mas; una nota al pie
        sobre que esto no es un diagnostico llegaria tarde a quien mas falta le
        hace.
      */}
      <p
        role="note"
        className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
      >
        <strong>Esto no es un diagnostico.</strong> Es una orientacion
        automatica para ayudarle a elegir con quien agendar. No sustituye una
        consulta, y si tiene un dolor intenso o una urgencia, llame directamente
        a la clinica.
      </p>

      <label className="block text-sm text-gray-700">
        ¿Que molestia tiene?
        <textarea
          value={descripcion}
          onChange={(evento) => setDescripcion(evento.target.value)}
          maxLength={MAX_DESCRIPCION}
          aria-describedby="ayuda-descripcion-triaje"
          disabled={autotriaje.isPending}
          rows={4}
          placeholder="Por ejemplo: me duele un molar de abajo a la derecha desde anoche, sobre todo al morder y con el frio."
          className="mt-2 block w-full rounded-xl border border-gray-300 px-3 py-3 text-base text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-60"
        />
      </label>

      <p id="ayuda-descripcion-triaje" className="mt-2 text-sm text-gray-600">
        {/*
          EL MINIMO SE EXPLICA, no solo se impone. El backend exige 10 caracteres
          para no gastar una llamada facturada en «me duele»; un boton gris sin
          motivo haria pensar que la pantalla no funciona.
        */}
        {limpia.length < MIN_DESCRIPCION
          ? `Escriba al menos ${MIN_DESCRIPCION} caracteres: con menos no hay suficiente para orientarle.`
          : `${limpia.length} de ${MAX_DESCRIPCION} caracteres.`}
      </p>

      <Button
        type="button"
        className="mt-3 bg-emerald-700 text-white hover:bg-emerald-800"
        onClick={enviar}
        disabled={!puedeEnviar || autotriaje.isPending}
      >
        {autotriaje.isPending && (
          <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
        )}
        {autotriaje.isPending ? 'Orientando…' : 'Orientar mi molestia'}
      </Button>

      {autotriaje.isError && (
        <p
          role="alert"
          className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800"
        >
          {mensajeParaUsuario(autotriaje.error)} Puede volver a intentarlo o
          reservar directamente desde la pestaña «Reservar».
        </p>
      )}

      {sesion !== null && (
        <div className="mt-5 space-y-3">
          <ResultadoTriaje sesion={sesion} />

          {/*
            DOS COSAS QUE EL RESULTADO NO DICE Y HAY QUE DECIR AQUI.

            1. NO SE AGENDO NADA. `ResultadoTriaje` presenta la sugerencia, y una
               sugerencia con aspecto de resultado oficial invita a pensar que el
               sistema ya hizo algo. La accion siguiente es del paciente — y si
               reserva ahora, la orientacion viaja con la cita.
            2. NO SE PUEDE RECUPERAR. El portal no tiene forma de volver a pedir
               esta sesion: `GET /triaje/:id` esta cerrado a este rol. Decirlo
               evita que alguien recargue para «volver a verlo» y lo pierda.
          */}
          <p className="rounded-md bg-gray-50 px-3 py-2 text-sm text-gray-700">
            Esta orientacion <strong>no reserva ninguna cita</strong>. Si
            reserva con el botón «Reservar con esta orientación», su descripción
            y la orientación se adjuntarán para el odontólogo asignado.
            Recepción no las ve; puede quitar la orientación antes de reservar.
            Y <strong>no se guarda en su portal</strong>, asi que si recarga la
            pagina tendra que volver a describir la molestia.
          </p>
          <button
            type="button"
            onClick={() => onReservar(sesion)}
            className="inline-flex items-center rounded-md bg-emerald-700 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
          >
            Reservar con esta orientacion
          </button>
        </div>
      )}
    </div>
  );
}
