'use client';

import { motion } from 'motion/react';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import {
  DISPOSICION_ARCADAS,
  ESTADOS_DE_PIEZA,
  PRESENTACION_DE_ESTADO,
  nombreDeLaPieza,
  piezasDelCuadrante,
} from '@/lib/fdi';
import type {
  EstadoPieza,
  OdontogramaRespuesta,
  PiezaVigenteRespuesta,
} from '@/types/api';

/**
 * Odontograma FDI consolidado: las 32 piezas permanentes.
 *
 * SE PINTAN LAS 32, no solo las que tienen anotacion. El backend devuelve
 * unicamente las piezas registradas —como mucho 32 filas, sin paginar, porque el
 * limite lo pone la anatomia— y el resto se representa aqui como "sin registro".
 * Mostrar solo lo anotado dejaria un mapa con huecos que se leerian como piezas
 * ausentes, que es precisamente lo contrario de lo que significan.
 *
 * LA DISPOSICION NO ES DECORATIVA. Los cuadrantes 1 y 2 forman el maxilar
 * superior y el 3 y 4 el inferior; los de la derecha del paciente se pintan
 * invertidos para que los incisivos centrales queden en el centro, como en una
 * boca vista de frente. Una rejilla ordenada de 11 a 48 seria correcta como
 * lista y desorientadora como mapa.
 *
 * Cada pieza es un BOTON real: se recorre con Tab y se activa con Enter o
 * Espacio, sin manejadores de teclado propios.
 *
 * PINTA TANTO EL CONSOLIDADO COMO EL DE UNA CONSULTA (2026-10-09). Recibe solo el
 * resumen y las piezas, que es lo que tienen en comun `GET /odontogramas/:id` y
 * el `odontograma` de cada ficha del historial: el mismo dibujo para «como esta
 * la boca hoy» y para «que se anoto en esa consulta».
 *
 * LA LEYENDA ES INTERACTIVA: pulsar un estado resalta las piezas que lo tienen y
 * atenua las demas. Es un filtro de lectura, no cambia nada; volver a pulsarlo
 * lo quita. Cada entrada es un boton con `aria-pressed`.
 */

export type DatosDeOdontograma = Pick<
  OdontogramaRespuesta,
  | 'piezasRegistradas'
  | 'piezasAusentes'
  | 'piezasQueRequierenTratamiento'
  | 'piezas'
>;

interface Props {
  readonly odontograma: DatosDeOdontograma | undefined;
  readonly seleccionada: number | undefined;
  readonly onSeleccionar: (numeroPieza: number) => void;
  /**
   * Rotulo del resumen. «Piezas con registro» en el consolidado; en una
   * consulta, «Piezas anotadas», porque lo que no se anoto ese dia no se miro.
   */
  readonly rotuloRegistradas?: string;
}

export function OdontogramaFdi({
  odontograma,
  seleccionada,
  onSeleccionar,
  rotuloRegistradas = 'Piezas con registro',
}: Props) {
  const [resaltado, setResaltado] = useState<EstadoPieza | null>(null);

  const porNumero = new Map<number, PiezaVigenteRespuesta>();
  for (const pieza of odontograma?.piezas ?? []) {
    porNumero.set(pieza.numeroPieza, pieza);
  }

  const presentes = new Set(
    (odontograma?.piezas ?? []).map((pieza) => pieza.estado),
  );

  return (
    <div className="space-y-5">
      <ResumenDelOdontograma
        odontograma={odontograma}
        rotuloRegistradas={rotuloRegistradas}
      />

      <div className="space-y-4">
        {DISPOSICION_ARCADAS.map((arcada) => (
          <section key={arcada.arcada} aria-label={arcada.arcada}>
            <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {arcada.arcada}
            </h3>

            <div className="flex flex-wrap gap-4">
              {arcada.filas.map((fila) => (
                <div key={fila.cuadrante} className="min-w-0 flex-1">
                  <p className="mb-1.5 text-[11px] text-muted-foreground">
                    {fila.etiqueta}
                  </p>
                  <ul className="flex list-none flex-wrap gap-1 p-0">
                    {piezasDelCuadrante(fila.cuadrante, fila.invertido).map(
                      (numero) => (
                        <li key={numero}>
                          <PiezaDental
                            numero={numero}
                            pieza={porNumero.get(numero)}
                            seleccionada={seleccionada === numero}
                            onSeleccionar={onSeleccionar}
                            atenuada={
                              resaltado !== null &&
                              porNumero.get(numero)?.estado !== resaltado
                            }
                          />
                        </li>
                      ),
                    )}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>

      <Leyenda
        resaltado={resaltado}
        presentes={presentes}
        onResaltar={(estado) =>
          setResaltado((actual) => (actual === estado ? null : estado))
        }
      />
    </div>
  );
}

function PiezaDental({
  numero,
  pieza,
  seleccionada,
  onSeleccionar,
  atenuada,
}: {
  numero: number;
  pieza: PiezaVigenteRespuesta | undefined;
  seleccionada: boolean;
  onSeleccionar: (numeroPieza: number) => void;
  atenuada: boolean;
}) {
  const presentacion =
    pieza === undefined ? undefined : PRESENTACION_DE_ESTADO[pieza.estado];

  /*
    El nombre accesible lleva el estado EN TEXTO, no solo el numero. Para quien
    navega con lector de pantalla, "18" no dice nada: "18, tercer molar superior
    derecho, caries" es la informacion completa de la celda.
  */
  const descripcion = `${numero}, ${nombreDeLaPieza(numero)}, ${
    presentacion?.etiqueta ?? 'sin registro'
  }`;

  return (
    <motion.button
      type="button"
      layout
      whileTap={{ scale: 0.94 }}
      aria-pressed={seleccionada}
      aria-label={descripcion}
      onClick={() => onSeleccionar(numero)}
      className={`flex size-11 flex-col items-center justify-center rounded-md border-2 text-[11px] leading-none font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
        presentacion?.clase ??
        'border-dashed border-border bg-background text-muted-foreground'
      } ${seleccionada ? 'ring-2 ring-foreground ring-offset-1' : ''} ${
        atenuada ? 'opacity-25 print:opacity-100' : ''
      }`}
    >
      <span className="tabular-nums">{numero}</span>
      {/*
        La abreviatura NO es el unico portador del estado —el nombre accesible lo
        lleva completo— pero evita depender del color para quien si ve la
        pantalla (WCAG 2.2, criterio 1.4.1).
      */}
      <span aria-hidden="true" className="mt-0.5 opacity-80">
        {presentacion?.corta ?? '·'}
      </span>
    </motion.button>
  );
}

function ResumenDelOdontograma({
  odontograma,
  rotuloRegistradas,
}: {
  odontograma: DatosDeOdontograma | undefined;
  rotuloRegistradas: string;
}) {
  const metricas = [
    {
      etiqueta: rotuloRegistradas,
      valor: `${odontograma?.piezasRegistradas ?? 0} / 32`,
    },
    { etiqueta: 'Ausentes', valor: String(odontograma?.piezasAusentes ?? 0) },
    {
      etiqueta: 'Requieren tratamiento',
      valor: String(odontograma?.piezasQueRequierenTratamiento ?? 0),
    },
  ];

  return (
    <dl className="grid gap-3 sm:grid-cols-3">
      {metricas.map((metrica) => (
        <div
          key={metrica.etiqueta}
          className="rounded-lg border border-border bg-card px-3 py-2"
        >
          <dt className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            {metrica.etiqueta}
          </dt>
          <dd className="mt-0.5 text-lg font-semibold tabular-nums text-card-foreground">
            {metrica.valor}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Leyenda({
  resaltado,
  presentes,
  onResaltar,
}: {
  resaltado: EstadoPieza | null;
  presentes: ReadonlySet<EstadoPieza>;
  onResaltar: (estado: EstadoPieza) => void;
}) {
  return (
    <div>
      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        Leyenda
        <span className="ml-1 normal-case tracking-normal print:hidden">
          · pulse un estado para resaltarlo
        </span>
      </h3>
      <ul className="flex list-none flex-wrap gap-2 p-0">
        {ESTADOS_DE_PIEZA.map((estado) => {
          const presentacion = PRESENTACION_DE_ESTADO[estado];
          const activo = resaltado === estado;
          return (
            <li key={estado}>
              <button
                type="button"
                aria-pressed={activo}
                onClick={() => onResaltar(estado)}
                className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <Badge
                  variant="outline"
                  className={`${presentacion.clase} cursor-pointer font-medium transition ${
                    activo ? 'ring-2 ring-foreground ring-offset-1' : ''
                  } ${
                    resaltado !== null && !activo ? 'opacity-50' : ''
                  } ${presentes.has(estado) ? '' : 'border-dashed'}`}
                >
                  <span aria-hidden="true" className="mr-1 font-bold">
                    {presentacion.corta}
                  </span>
                  {presentacion.etiqueta}
                </Badge>
              </button>
            </li>
          );
        })}
        <li>
          <Badge variant="outline" className="border-dashed text-muted-foreground">
            <span aria-hidden="true" className="mr-1 font-bold">
              ·
            </span>
            Sin registro
          </Badge>
        </li>
      </ul>
    </div>
  );
}
