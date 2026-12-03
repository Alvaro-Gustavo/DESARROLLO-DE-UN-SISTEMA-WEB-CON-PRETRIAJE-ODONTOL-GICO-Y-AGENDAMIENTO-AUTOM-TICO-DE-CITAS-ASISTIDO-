import type { EstadoPieza } from '@/types/api';

/**
 * Notacion FDI (ISO 3950) para la denticion permanente.
 *
 * LA REGLA NO ES UN RANGO, Y AHI ESTA TODO EL ASUNTO.
 *
 * FDI numera cada pieza con dos digitos: el primero es el cuadrante (1 a 4) y el
 * segundo la posicion dentro de ese cuadrante (1 a 8). De ahi salen exactamente
 * 32 piezas: 11-18, 21-28, 31-38 y 41-48.
 *
 * Escribirlo como "un numero entre 11 y 48" —que es la simplificacion natural—
 * admite **19, 20, 29, 30, 39 y 40**, que no corresponden a ninguna pieza
 * dental. Son SEIS huecos, no tres: uno por cada frontera entre cuadrantes.
 * Es el hallazgo H-07 de la auditoria estructural del DDL, corregido alli con un
 * CHECK por cuadrantes y verificado despues por la via de la API.
 *
 * Este archivo genera las piezas desde la regla en vez de listarlas a mano,
 * para que el hueco no pueda reaparecer por un error de transcripcion.
 */

export const CUADRANTES = [1, 2, 3, 4] as const;
export const POSICION_MINIMA = 1;
export const POSICION_MAXIMA = 8;

/** Las 32 piezas permanentes, derivadas de la regla. */
export const PIEZAS_PERMANENTES: readonly number[] = CUADRANTES.flatMap(
  (cuadrante) =>
    Array.from(
      { length: POSICION_MAXIMA - POSICION_MINIMA + 1 },
      (_, indice) => cuadrante * 10 + POSICION_MINIMA + indice,
    ),
);

export const esPiezaValida = (numero: number): boolean =>
  PIEZAS_PERMANENTES.includes(numero);

/**
 * Como se dispone la boca en pantalla.
 *
 * El orden importa clinicamente: los cuadrantes 1 y 2 son el maxilar superior
 * (derecho e izquierdo del PACIENTE) y el 3 y 4 el inferior. Dentro de cada
 * cuadrante la numeracion va del centro hacia atras, asi que los cuadrantes de
 * la izquierda de la pantalla se pintan invertidos para que el incisivo central
 * quede en el centro, como en una boca real vista de frente.
 *
 * Un odontologo lee el odontograma con esa disposicion; una rejilla ordenada de
 * 11 a 48 seria correcta como lista y desorientadora como mapa.
 */
export const DISPOSICION_ARCADAS = [
  {
    arcada: 'Maxilar superior',
    filas: [
      { cuadrante: 1, etiqueta: 'Superior derecho', invertido: true },
      { cuadrante: 2, etiqueta: 'Superior izquierdo', invertido: false },
    ],
  },
  {
    arcada: 'Mandibula inferior',
    filas: [
      { cuadrante: 4, etiqueta: 'Inferior derecho', invertido: true },
      { cuadrante: 3, etiqueta: 'Inferior izquierdo', invertido: false },
    ],
  },
] as const;

/** Piezas de un cuadrante, en el orden en que se pintan. */
export function piezasDelCuadrante(
  cuadrante: number,
  invertido: boolean,
): readonly number[] {
  const piezas = PIEZAS_PERMANENTES.filter(
    (pieza) => Math.floor(pieza / 10) === cuadrante,
  );
  return invertido ? [...piezas].reverse() : piezas;
}

/**
 * Nombre anatomico de una pieza, derivado de su posicion.
 *
 * Se muestra como texto accesible del boton: "18" no le dice nada a quien navega
 * con lector de pantalla, "tercer molar superior derecho" si.
 */
const NOMBRE_POR_POSICION: Record<number, string> = {
  1: 'incisivo central',
  2: 'incisivo lateral',
  3: 'canino',
  4: 'primer premolar',
  5: 'segundo premolar',
  6: 'primer molar',
  7: 'segundo molar',
  8: 'tercer molar',
};

const UBICACION_POR_CUADRANTE: Record<number, string> = {
  1: 'superior derecho',
  2: 'superior izquierdo',
  3: 'inferior izquierdo',
  4: 'inferior derecho',
};

export function nombreDeLaPieza(numero: number): string {
  const cuadrante = Math.floor(numero / 10);
  const posicion = numero % 10;
  const nombre = NOMBRE_POR_POSICION[posicion] ?? 'pieza';
  const ubicacion = UBICACION_POR_CUADRANTE[cuadrante] ?? '';
  return `${nombre} ${ubicacion}`.trim();
}

/**
 * Presentacion de cada estado.
 *
 * `etiqueta` es obligatoria en pantalla: el color NUNCA comunica solo. Un
 * odontograma donde el estado se distingue unicamente por tono es inservible
 * para quien no distingue esos tonos (WCAG 2.2, criterio 1.4.1), y aqui la
 * confusion entre "sana" y "extraccion indicada" no es un detalle estetico.
 */
export const PRESENTACION_DE_ESTADO: Record<
  EstadoPieza,
  { etiqueta: string; corta: string; clase: string }
> = {
  SANA: {
    etiqueta: 'Sana',
    corta: 'S',
    clase: 'border-emerald-700 bg-emerald-50 text-emerald-900',
  },
  CARIES: {
    etiqueta: 'Caries',
    corta: 'C',
    clase: 'border-red-700 bg-red-50 text-red-900',
  },
  OBTURADA: {
    etiqueta: 'Obturada',
    corta: 'O',
    clase: 'border-blue-700 bg-blue-50 text-blue-900',
  },
  AUSENTE: {
    etiqueta: 'Ausente',
    corta: '—',
    clase: 'border-gray-400 bg-gray-100 text-gray-700',
  },
  CORONA: {
    etiqueta: 'Corona',
    corta: 'Co',
    clase: 'border-violet-700 bg-violet-50 text-violet-900',
  },
  ENDODONCIA: {
    etiqueta: 'Endodoncia',
    corta: 'E',
    clase: 'border-amber-700 bg-amber-50 text-amber-900',
  },
  EXTRACCION_INDICADA: {
    etiqueta: 'Extraccion indicada',
    corta: 'X',
    clase: 'border-red-800 bg-red-100 text-red-900',
  },
};

export const ESTADOS_DE_PIEZA: readonly EstadoPieza[] = [
  'SANA',
  'CARIES',
  'OBTURADA',
  'ENDODONCIA',
  'CORONA',
  'EXTRACCION_INDICADA',
  'AUSENTE',
];

/** Limites que reenuncia el backend; ver `lib/validacion/tratamiento.ts`. */
export const MAX_TEXTO_CLINICO = 5000;
export const MAX_OBSERVACION = 500;
