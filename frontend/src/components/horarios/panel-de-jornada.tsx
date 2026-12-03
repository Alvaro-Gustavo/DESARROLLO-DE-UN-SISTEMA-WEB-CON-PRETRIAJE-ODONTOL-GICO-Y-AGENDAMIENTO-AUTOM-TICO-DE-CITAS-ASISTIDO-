'use client';

import { useMemo, useState } from 'react';

import { EditorDeJornada } from '@/components/horarios/editor-de-jornada';
import { ExcepcionesDeCalendario } from '@/components/horarios/excepciones-de-calendario';
import { RejillaDeDisponibilidad } from '@/components/horarios/rejilla-de-disponibilidad';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Label } from '@/components/ui/label';
import { useMiPerfilDoctor } from '@/lib/query/use-catalogo';
import {
  useDefinirJornada,
  useDisponibilidad,
  useEliminarExcepcion,
  useExcepciones,
  useJornadaDe,
  useRegistrarExcepcion,
} from '@/lib/query/use-horarios';
import type { BandaEditable } from '@/lib/validacion/jornada';

/**
 * Panel de jornada, excepciones y disponibilidad del profesional autenticado.
 *
 * TRES RECURSOS EN UNA PANTALLA, y no es acumulacion: es que separarlos haria la
 * configuracion imposible de comprobar. La jornada y las excepciones son las dos
 * entradas de la rejilla, y la rejilla es su resultado. Verlos juntos es lo que
 * convierte «configurar un horario» en algo verificable — antes de esta pantalla el
 * odontologo definia su semana sin poder ver nunca que huecos producia.
 *
 * SE PIDE LA JORNADA POR `doctorId`, no por `/horarios/mi-jornada`, aunque el
 * segundo endpoint exista y sea mas corto. El motivo es practico: las excepciones y
 * la disponibilidad necesitan el `doctorId` de todas formas, asi que hay que
 * resolverlo con `/doctores/mi-perfil`; y una vez resuelto, usar dos formas
 * distintas de pedir lo mismo dejaria dos entradas de cache para una jornada.
 *
 * LA VENTANA POR OMISION ES DE 14 DIAS desde hoy. Dos semanas es lo que un
 * profesional revisa de un vistazo, y queda muy por debajo del techo de 62 dias por
 * consulta del backend.
 */

const DIAS_DE_VENTANA = 14;

const DURACIONES = [
  { minutos: 30, etiqueta: '30 min (1 bloque)' },
  { minutos: 45, etiqueta: '45 min (ocupa 60)' },
  { minutos: 60, etiqueta: '60 min (2 bloques)' },
  { minutos: 90, etiqueta: '90 min (3 bloques)' },
] as const;

/** `YYYY-MM-DD` de hoy, en la zona del navegador. */
const hoyIso = (): string => {
  const ahora = new Date();

  return [
    ahora.getFullYear(),
    String(ahora.getMonth() + 1).padStart(2, '0'),
    String(ahora.getDate()).padStart(2, '0'),
  ].join('-');
};

const sumarDias = (iso: string, dias: number): string => {
  const [anio, mes, dia] = iso.split('-').map(Number);
  const resultado = new Date(Date.UTC(anio, mes - 1, dia + dias));

  return resultado.toISOString().slice(0, 10);
};

export function PanelDeJornada() {
  const perfil = useMiPerfilDoctor();
  const doctorId = perfil.data?.id;

  const [desde, setDesde] = useState(hoyIso);
  const [duracion, setDuracion] = useState<number>(30);

  const hasta = useMemo(() => sumarDias(desde, DIAS_DE_VENTANA - 1), [desde]);

  const jornada = useJornadaDe(doctorId);
  const excepciones = useExcepciones(doctorId, desde, hasta);
  const disponibilidad = useDisponibilidad(doctorId, desde, hasta, duracion);

  const guardarJornada = useDefinirJornada(doctorId, doctorId ?? 'sin-doctor');
  const crearExcepcion = useRegistrarExcepcion(doctorId, desde, hasta);
  const retirarExcepcion = useEliminarExcepcion(doctorId, desde, hasta);

  /*
    EL ROL ODONTOLOGO NO GARANTIZA PERFIL DE DOCTOR.

    Es la distincion ROL / PERFIL que documenta `PerfilDoctorPort` en el backend:
    una cuenta puede tener el rol sin que administracion le haya dado de alta la
    ficha profesional. No es un error del sistema, es un paso administrativo que
    falta, y decirlo asi evita que el usuario crea que la pantalla esta rota.
  */
  if (perfil.isError) {
    return (
      <Alert variant="destructive" role="alert">
        <AlertTitle>No hay perfil profesional asociado</AlertTitle>
        <AlertDescription>
          Esta cuenta tiene rol de odontologo pero no tiene ficha de doctor dada de
          alta, asi que todavia no puede declarar una jornada laboral. Solicitelo a
          administracion.
        </AlertDescription>
      </Alert>
    );
  }

  if (perfil.isLoading || doctorId === undefined) {
    return <p className="text-sm text-gray-500">Cargando perfil...</p>;
  }

  const enviarJornada = (bandas: readonly BandaEditable[]) => {
    guardarJornada.mutate({
      bandas: bandas.map((banda) => ({
        dia: banda.dia,
        horaInicio: banda.horaInicio,
        horaFin: banda.horaFin,
      })),
    });
  };

  return (
    <section className="space-y-10">
      <header>
        <h1 className="text-xl font-semibold text-gray-800">
          Mi jornada laboral
        </h1>
        <p className="mt-2 max-w-3xl text-sm text-gray-600">
          Declare los tramos en que atiende cada dia de la semana y las
          excepciones de calendario. Abajo vera los huecos de 30 minutos que su
          configuracion oferta de verdad.
        </p>
      </header>

      <div>
        <h2 className="text-base font-medium text-gray-800">Semana tipo</h2>
        <p className="mt-1 text-sm text-gray-600">
          Se guarda la semana completa de una vez: los tramos de un mismo dia no
          pueden cruzarse.
        </p>

        <div className="mt-4">
          {jornada.isLoading ? (
            <p className="text-sm text-gray-500">Cargando jornada...</p>
          ) : jornada.data === undefined ? (
            <p className="text-sm text-red-700" role="alert">
              No se pudo cargar la jornada.
            </p>
          ) : (
            <EditorDeJornada
              jornada={jornada.data}
              guardando={guardarJornada.isPending}
              onGuardar={enviarJornada}
              editable
            />
          )}
        </div>
      </div>

      <div>
        <h2 className="text-base font-medium text-gray-800">
          Excepciones de calendario
        </h2>
        <p className="mt-1 text-sm text-gray-600">
          Un cierre puntual o una apertura extraordinaria, sin tocar la semana
          tipo.
        </p>

        <div className="mt-4">
          <ExcepcionesDeCalendario
            doctorId={doctorId}
            excepciones={excepciones.data ?? []}
            cargando={excepciones.isLoading}
            guardando={crearExcepcion.isPending}
            eliminandoId={
              retirarExcepcion.isPending
                ? (retirarExcepcion.variables as string)
                : null
            }
            onRegistrar={(cuerpo) => crearExcepcion.mutate(cuerpo)}
            onEliminar={(id) => retirarExcepcion.mutate(id)}
            editable
          />
        </div>
      </div>

      <div>
        <h2 className="text-base font-medium text-gray-800">
          Huecos ofertables
        </h2>
        <p className="mt-1 text-sm text-gray-600">
          El cruce de su jornada, sus excepciones y las citas ya tomadas. Es lo que
          vera el paciente al reservar.
        </p>

        <div className="mt-4 flex flex-wrap items-end gap-4">
          <div>
            <Label htmlFor="rejilla-desde">Desde</Label>
            <input
              id="rejilla-desde"
              type="date"
              value={desde}
              onChange={(e) => {
                if (e.target.value !== '') {
                  setDesde(e.target.value);
                }
              }}
              className="mt-1 block h-9 rounded-lg border border-gray-300 bg-white px-2 text-sm"
            />
          </div>

          <div>
            <Label htmlFor="rejilla-duracion">Duracion del tratamiento</Label>
            <select
              id="rejilla-duracion"
              value={duracion}
              onChange={(e) => setDuracion(Number(e.target.value))}
              className="mt-1 block h-9 rounded-lg border border-gray-300 bg-white px-2 text-sm"
            >
              {DURACIONES.map((opcion) => (
                <option key={opcion.minutos} value={opcion.minutos}>
                  {opcion.etiqueta}
                </option>
              ))}
            </select>
          </div>

          <p className="text-sm text-gray-600">
            Ventana de {DIAS_DE_VENTANA} dias, hasta {hasta}.
          </p>
        </div>

        <div className="mt-4">
          <RejillaDeDisponibilidad
            rejilla={disponibilidad.data}
            cargando={disponibilidad.isLoading}
            error={disponibilidad.error}
          />
        </div>
      </div>
    </section>
  );
}
