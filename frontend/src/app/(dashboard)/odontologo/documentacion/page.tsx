'use client';

import { useRef, useState } from 'react';

import { GrabadorVoz } from '@/components/asistencia/grabador-voz';
import { RevisionPropuesta } from '@/components/asistencia/revision-propuesta';
import { BuscadorDePaciente } from '@/components/agenda/buscador-de-paciente';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  useConfirmarDocumentacion,
  useExtraerDocumentacion,
  useTranscribirDictado,
} from '@/lib/query/use-asistencia';
import { incorporarTranscripcion } from '@/lib/voz/grabacion';
import type {
  PacienteRespuesta,
  PropuestaDocumentacionRespuesta,
} from '@/types/api';

/**
 * Documentacion clinica asistida (Modulo 6, funcion 2).
 *
 * DOS PASOS QUE NO SE PUEDEN FUSIONAR: dictar y estructurar por un lado, revisar
 * y firmar por otro. Un unico boton que dictara y guardara seria mas comodo y
 * convertiria una salida de modelo de lenguaje en un acto medico firmado sin que
 * nadie la leyera — en una tabla que despues no admite correccion. La pausa ES
 * el control.
 *
 * LO QUE SE GUARDA NO SE PUEDE DESHACER. `fichas_clinicas` y
 * `odontograma_piezas` rechazan UPDATE, DELETE y TRUNCATE a nivel de motor. Por
 * eso el diagnostico lo escribe el odontologo aqui y no lo propone el modelo: el
 * contrato de extraccion ni siquiera tiene ese campo.
 *
 * EL DICTADO POR VOZ AÑADE UNA REVISION, NO UN ATAJO (2026-10-07). La grabacion
 * se transcribe y el texto cae en el mismo `<textarea>` que se teclea; de ahi no
 * sale hasta que el odontologo pulsa «Estructurar dictado». Asi hay DOS lecturas
 * humanas entre la voz y el historial: la de la transcripcion, donde se ve un
 * «26» oido como «36», y la de la propuesta estructurada.
 */

const MIN_DICTADO = 20;
const MAX_DICTADO = 4000;

export default function PaginaDocumentacionAsistida() {
  const [paciente, setPaciente] = useState<PacienteRespuesta | undefined>();
  const [dictado, setDictado] = useState('');
  const [propuesta, setPropuesta] =
    useState<PropuestaDocumentacionRespuesta | null>(null);
  const [incluidos, setIncluidos] = useState<ReadonlySet<number>>(new Set());
  const [diagnostico, setDiagnostico] = useState('');
  const [notas, setNotas] = useState('');

  const transcribir = useTranscribirDictado();
  const extraer = useExtraerDocumentacion();
  const areaDictado = useRef<HTMLTextAreaElement>(null);
  const confirmar = useConfirmarDocumentacion(paciente?.id);

  const dictadoLimpio = dictado.trim();
  const dictadoValido =
    dictadoLimpio.length >= MIN_DICTADO && dictadoLimpio.length <= MAX_DICTADO;

  function alGrabar(grabacion: Blob): void {
    transcribir.mutate(grabacion, {
      onSuccess: ({ texto }) => {
        // Se ANADE a lo que hubiera: ver `incorporarTranscripcion`. Con la
        // forma funcional, un texto tecleado mientras se transcribia tampoco
        // se pierde.
        setDictado((anterior) => incorporarTranscripcion(anterior, texto));
        // El foco va al texto: lo siguiente que toca hacer es leerlo.
        areaDictado.current?.focus();
      },
    });
  }

  function estructurar(evento: React.FormEvent): void {
    evento.preventDefault();
    if (!dictadoValido || extraer.isPending) {
      return;
    }

    extraer.mutate(
      { dictado: dictadoLimpio },
      {
        onSuccess: (resultado) => {
          setPropuesta(resultado);
          // Todos marcados de partida: el caso normal es que la extraccion sea
          // correcta, y obligar a marcar uno a uno lo que ya esta bien empuja a
          // pulsar sin leer, que es lo contrario de revisar.
          setIncluidos(new Set(resultado.hallazgos.map((_, indice) => indice)));
          // Las notas del asistente entran como borrador editable, no como
          // texto fijo: lo que se firma es lo que el odontologo deja escrito.
          setNotas(resultado.notas);
        },
      },
    );
  }

  function alternar(indice: number): void {
    setIncluidos((anterior) => {
      const siguiente = new Set(anterior);
      if (siguiente.has(indice)) {
        siguiente.delete(indice);
      } else {
        siguiente.add(indice);
      }
      return siguiente;
    });
  }

  function descartar(): void {
    setPropuesta(null);
    setIncluidos(new Set());
  }

  function firmar(): void {
    if (paciente === undefined || confirmar.isPending) {
      return;
    }

    const hallazgos = (propuesta?.hallazgos ?? [])
      .filter((_, indice) => incluidos.has(indice))
      .map((hallazgo) => ({
        numeroPieza: hallazgo.numeroPieza,
        estado: hallazgo.estado,
        observacion: hallazgo.observacion ?? undefined,
      }));

    confirmar.mutate(
      {
        pacienteId: paciente.id,
        diagnostico: diagnostico.trim() === '' ? undefined : diagnostico.trim(),
        notas: notas.trim() === '' ? undefined : notas.trim(),
        hallazgos,
      },
      {
        onSuccess: () => {
          // Se limpia todo: la ficha ya esta firmada y dejar el borrador en
          // pantalla invita a firmarlo otra vez, creando un duplicado que no se
          // puede borrar.
          setPropuesta(null);
          setIncluidos(new Set());
          setDictado('');
          setDiagnostico('');
          setNotas('');
        },
      },
    );
  }

  // Misma regla que `FichaClinica.exigirContenido` en el dominio: una ficha sin
  // diagnostico ni notas no es un acto clinico registrado.
  const tieneContenido =
    diagnostico.trim().length > 0 || notas.trim().length > 0;
  const puedeFirmar =
    paciente !== undefined && tieneContenido && !confirmar.isPending;

  return (
    <section className="max-w-3xl">
      <h1 className="text-xl font-semibold text-gray-800">
        Documentacion asistida
      </h1>
      <p className="mt-2 text-sm text-gray-600">
        Dicte libremente y el asistente lo estructura en hallazgos por pieza.{' '}
        <strong className="font-semibold text-gray-800">
          Nada se guarda hasta que usted lo firma.
        </strong>
      </p>

      {/* ---------- PASO 1: DICTAR ---------- */}
      <form onSubmit={estructurar} className="mt-6">
        <Label htmlFor="dictado">Dictado de la consulta</Label>
        <div className="mt-2">
          <GrabadorVoz
            onGrabacionLista={alGrabar}
            transcribiendo={transcribir.isPending}
          />
        </div>
        <textarea
          ref={areaDictado}
          id="dictado"
          value={dictado}
          onChange={(evento) => setDictado(evento.target.value)}
          maxLength={MAX_DICTADO}
          rows={6}
          placeholder="Ej.: La 26 presenta caries en cara distal. La 11 ya esta obturada. Se indica obturacion en la proxima sesion."
          className="mt-2 w-full rounded-lg border border-gray-300 p-3 text-sm text-gray-800 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          aria-describedby="ayuda-dictado"
        />

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p id="ayuda-dictado" className="text-xs text-gray-500">
            Minimo {MIN_DICTADO} caracteres. Nombre las piezas por su numero FDI.
          </p>
          <span
            className={`text-xs tabular-nums ${
              dictadoLimpio.length > MAX_DICTADO
                ? 'font-semibold text-red-700'
                : 'text-gray-500'
            }`}
          >
            {dictadoLimpio.length}/{MAX_DICTADO}
          </span>
        </div>

        {dictadoLimpio.length > MAX_DICTADO ? (
          /*
            Solo puede pasar con una transcripcion: el `maxLength` impide
            teclear mas, pero no frena un valor asignado por codigo. No se
            recorta en silencio —se perderia el final del dictado sin que el
            odontologo lo supiera—: se le pide que lo acorte el.
          */
          <p className="mt-1 text-xs text-red-700">
            La transcripcion supera el maximo. Acorte el texto antes de
            estructurarlo.
          </p>
        ) : null}

        <Button
          type="submit"
          disabled={!dictadoValido || extraer.isPending}
          className="mt-4"
        >
          {extraer.isPending ? 'Estructurando…' : 'Estructurar dictado'}
        </Button>
      </form>

      {extraer.isError ? (
        <Alert className="mt-6">
          <AlertTitle>El asistente no pudo estructurar el dictado</AlertTitle>
          <AlertDescription>
            Puede registrar el acto clinico a mano desde Fichas clinicas. La
            asistencia ahorra tecleo, no es necesaria para documentar.
          </AlertDescription>
        </Alert>
      ) : null}

      {/* ---------- PASO 2: REVISAR Y FIRMAR ---------- */}
      {propuesta !== null ? (
        <div className="mt-6 space-y-6">
          <RevisionPropuesta
            propuesta={propuesta}
            incluidos={incluidos}
            onAlternar={alternar}
            onDescartar={descartar}
          />

          <div className="rounded-xl border border-gray-300 p-5">
            <h2 className="text-base font-semibold text-gray-800">
              Firmar el acto clinico
            </h2>

            <div className="mt-4">
              <Label htmlFor="paciente-doc">Paciente</Label>
              <div className="mt-2">
                <BuscadorDePaciente
                  seleccionado={paciente}
                  onSeleccionar={setPaciente}
                  idDescripcion="ayuda-paciente-doc"
                />
              </div>
              <p id="ayuda-paciente-doc" className="mt-1 text-xs text-gray-500">
                Se indica al firmar, no al dictar: el dictado no se guarda y no
                necesita saber de quien es.
              </p>
            </div>

            <div className="mt-4">
              <Label htmlFor="diagnostico">Diagnostico</Label>
              <textarea
                id="diagnostico"
                value={diagnostico}
                onChange={(evento) => setDiagnostico(evento.target.value)}
                rows={3}
                className="mt-2 w-full rounded-lg border border-gray-300 p-3 text-sm text-gray-800 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                aria-describedby="ayuda-diagnostico"
              />
              <p id="ayuda-diagnostico" className="mt-1 text-xs text-gray-500">
                {/*
                  Vacio a proposito: el asistente NO lo rellena. El contrato de
                  extraccion no tiene este campo — el modelo transcribe, no
                  diagnostica.
                */}
                Lo escribe usted. El asistente no propone diagnosticos.
              </p>
            </div>

            <div className="mt-4">
              <Label htmlFor="notas">Notas de la consulta</Label>
              <textarea
                id="notas"
                value={notas}
                onChange={(evento) => setNotas(evento.target.value)}
                rows={4}
                className="mt-2 w-full rounded-lg border border-gray-300 p-3 text-sm text-gray-800 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              />
              <p className="mt-1 text-xs text-gray-500">
                Borrador del asistente. Editelo: lo que se firma es este texto.
              </p>
            </div>

            <Alert className="mt-4">
              <AlertTitle>Esto es definitivo</AlertTitle>
              <AlertDescription>
                Se creara una ficha nueva con {incluidos.size} anotacion(es). El
                historial clinico no admite edicion ni borrado: una correccion se
                registra como una ficha posterior.
              </AlertDescription>
            </Alert>

            <Button
              type="button"
              onClick={firmar}
              disabled={!puedeFirmar}
              className="mt-4"
            >
              {confirmar.isPending ? 'Registrando…' : 'Firmar y registrar'}
            </Button>

            {!tieneContenido ? (
              <p className="mt-2 text-xs text-gray-500">
                Escriba al menos un diagnostico o unas notas.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
