'use client';

import { Badge } from '@/components/ui/badge';
import type {
  DiaDeDisponibilidadRespuesta,
  DisponibilidadRespuesta,
  MotivoSinHuecos,
} from '@/types/api';

/**
 * Vista de la rejilla de huecos ofertables (RF-06, RN-01, RN-03, RN-04).
 *
 * Es la primera pantalla que consume `GET /disponibilidad`, y de momento es una
 * vista de SOLO LECTURA: muestra lo que el paciente podra elegir cuando exista la
 * reserva (fase 4). Se construye ahora, antes de que haya nada que reservar,
 * porque es lo que permite al profesional comprobar que su jornada y sus
 * excepciones producen la oferta que esperaba — hasta ahora configuraba a ciegas.
 *
 * LOS DIAS SIN HUECOS SE PINTAN, con su motivo, en vez de omitirse. Y el motivo
 * importa porque la accion que resuelve cada uno es distinta: «fuera de jornada» se
 * arregla en el editor de arriba, «cerrado por excepcion» retirando la excepcion,
 * «agenda completa» no se arregla, y «ya es tarde» se arregla esperando a manana.
 * Un dia en blanco sin explicacion dejaria al usuario sin saber cual de los cuatro
 * es.
 *
 * NO SE RECALCULA NADA AQUI. Las horas vienen ya en `HH:MM` de la zona del
 * consultorio y el redondeo a bloques de 30 lo hizo el servidor. Convertir el
 * instante UTC en este componente seria una segunda implementacion de la
 * conversion de zona, que es exactamente lo que el backend centraliza en un unico
 * sitio para que no haya dos.
 */

const EXPLICACION: Readonly<Record<MotivoSinHuecos, string>> = {
  FUERA_DE_JORNADA: 'No atiende este dia de la semana',
  CERRADO_POR_EXCEPCION: 'Cerrado por una excepcion de calendario',
  AGENDA_COMPLETA: 'Sin huecos: la agenda esta llena',
  ANTICIPACION_INSUFICIENTE:
    'Quedan huecos, pero ya no cumplen las 2 h de anticipacion minima',
  DURACION_NO_CABE: 'Ningun tramo libre es lo bastante largo para esa duracion',
};

const ETIQUETAS_DIA = [
  'domingo',
  'lunes',
  'martes',
  'miercoles',
  'jueves',
  'viernes',
  'sabado',
];

/**
 * Nombre del dia de la semana a partir de `YYYY-MM-DD`.
 *
 * Se parsea a mano y se lee con `getUTCDay`, NO con `new Date(fecha).getDay()`: lo
 * segundo interpretaria la cadena como medianoche UTC y la mostraria en la zona del
 * navegador, de modo que un usuario al oeste de Greenwich veria el dia anterior. La
 * fecha que llega ya es el dia natural del consultorio y no hay que reinterpretarla.
 */
const nombreDelDia = (fecha: string): string => {
  const [anio, mes, dia] = fecha.split('-').map(Number);

  return ETIQUETAS_DIA[new Date(Date.UTC(anio, mes - 1, dia)).getUTCDay()];
};

function Dia({ dia }: { dia: DiaDeDisponibilidadRespuesta }) {
  const sinHuecos = dia.huecos.length === 0;

  return (
    <li
      className={`rounded-xl border p-4 ${
        sinHuecos ? 'border-dashed border-gray-300' : 'border-gray-300'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-gray-800">
          <span className="capitalize">{nombreDelDia(dia.fecha)}</span>{' '}
          <span className="font-normal text-gray-600">{dia.fecha}</span>
        </h3>
        {!sinHuecos && (
          <Badge variant="secondary">
            {dia.huecos.length} {dia.huecos.length === 1 ? 'hueco' : 'huecos'}
          </Badge>
        )}
      </div>

      {sinHuecos ? (
        <p className="mt-3 text-sm text-gray-500">
          {dia.motivoSinHuecos === null
            ? 'Sin huecos.'
            : EXPLICACION[dia.motivoSinHuecos]}
        </p>
      ) : (
        <ul className="mt-3 flex list-none flex-wrap gap-2 p-0">
          {dia.huecos.map((hueco) => (
            <li key={hueco.inicioUtc}>
              {/*
                Un `<span>`, no un `<button>`: todavia no hay nada que reservar.
                Un boton que no hace nada al pulsarlo es peor que un dato
                presentado como dato — promete una accion que llega en la fase 4.
              */}
              <span
                className="inline-block rounded-md border border-gray-300 bg-gray-50 px-2 py-1 font-mono text-xs text-gray-800"
                title={`${hueco.inicio} a ${hueco.fin}`}
              >
                {hueco.inicio}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

interface Props {
  readonly rejilla: DisponibilidadRespuesta | undefined;
  readonly cargando: boolean;
  readonly error: unknown;
}

export function RejillaDeDisponibilidad({ rejilla, cargando, error }: Props) {
  if (cargando) {
    return <p className="text-sm text-gray-500">Calculando huecos...</p>;
  }

  if (error !== null && error !== undefined) {
    return (
      <p className="text-sm text-red-700" role="alert">
        No se pudo calcular la disponibilidad.
      </p>
    );
  }

  if (rejilla === undefined) {
    return null;
  }

  const totalHuecos = rejilla.dias.reduce(
    (total, dia) => total + dia.huecos.length,
    0,
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm text-gray-600">
        <Badge variant="outline">{rejilla.zona}</Badge>
        <span>
          Cada hueco ocupa{' '}
          <strong className="font-medium text-gray-800">
            {rejilla.duracionEfectivaMinutos} min
          </strong>
        </span>
        <span aria-hidden="true">·</span>
        <span>
          {totalHuecos} {totalHuecos === 1 ? 'hueco' : 'huecos'} en la ventana
        </span>
      </div>

      <ul className="grid list-none gap-4 p-0 lg:grid-cols-2">
        {rejilla.dias.map((dia) => (
          <Dia key={dia.fecha} dia={dia} />
        ))}
      </ul>

      <p className="text-xs text-gray-500">
        Los huecos se muestran como referencia. La reserva por el paciente llega en
        la siguiente fase.
      </p>
    </div>
  );
}
