import {
  MAX_NOTAS_EXTRAIDAS,
  MAX_OBSERVACION_EXTRAIDA,
} from './contrato-documentacion';
import { EstadoPieza } from './value-objects/estado-pieza.vo';
import { PIEZAS_PERMANENTES } from './value-objects/numero-pieza.vo';

/**
 * Prompt de sistema del extractor de documentacion clinica.
 *
 * LAS LISTAS SE GENERAN, NO SE ESCRIBEN. Tanto los estados como los numeros de
 * pieza salen de las mismas definiciones que validan la respuesta. Escribirlas a
 * mano crearia una segunda enunciacion de reglas que ya existen, y esa
 * duplicacion es exactamente el origen del hallazgo H-07: el DDL decia
 * `BETWEEN 11 AND 48` mientras la notacion FDI decia otra cosa. Si manana se
 * admitiera la denticion temporal, este texto cambiaria solo.
 *
 * EL MODELO NO DIAGNOSTICA, Y ESO SE SOSTIENE EN LA ESTRUCTURA, NO EN EL TEXTO.
 * El esquema no tiene ningun campo donde un diagnostico quepa: `estado` es un
 * enum cerrado y `notas` es un resumen de lo dictado. El campo `diagnostico` de
 * la ficha clinica lo escribe el doctor al confirmar, y este prompt no tiene
 * forma de rellenarlo. Las instrucciones de abajo refuerzan esa frontera, pero
 * no son lo que la garantiza (ASVS V13.2.1).
 */
export const VERSION_PROMPT_DOCUMENTACION = 'documentacion-v1';

const ESTADOS = Object.values(EstadoPieza)
  .map((estado) => `- ${estado}`)
  .join('\n');

/**
 * Los cuadrantes, derivados de PIEZAS_PERMANENTES en vez de escritos.
 *
 * Se agrupan de ocho en ocho porque esa es la estructura de la notacion: cada
 * cuadrante tiene ocho posiciones. Listar los 32 numeros seguidos seria correcto
 * y mucho menos legible para el modelo.
 */
const CUADRANTES = [1, 2, 3, 4]
  .map((cuadrante) => {
    const piezas = PIEZAS_PERMANENTES.filter(
      (pieza) => Math.floor(pieza / 10) === cuadrante,
    );
    return `- Cuadrante ${cuadrante}: ${piezas[0]} a ${piezas[piezas.length - 1]}`;
  })
  .join('\n');

/**
 * Los huecos de la numeracion, CALCULADOS.
 *
 * Son los numeros que caen dentro del rango pero no corresponden a ninguna pieza
 * —hoy 19, 20, 29, 30, 39 y 40—, y son exactamente los seis que el DDL original
 * aceptaba de mas con `BETWEEN 11 AND 48`. Se derivan en vez de escribirse por
 * el mismo motivo que todo lo demas en este archivo: escribirlos seria enunciar
 * otra vez la regla que ya enuncia PIEZAS_PERMANENTES, y una copia que nadie
 * actualiza es precisamente como nacio H-07.
 */
const primera = PIEZAS_PERMANENTES[0];
const ultima = PIEZAS_PERMANENTES[PIEZAS_PERMANENTES.length - 1];
const HUECOS = Array.from(
  { length: ultima - primera + 1 },
  (_, indice) => primera + indice,
)
  .filter((numero) => !PIEZAS_PERMANENTES.includes(numero))
  .join(', ');

export const SYSTEM_PROMPT_DOCUMENTACION = `Eres un asistente de transcripcion estructurada para una clinica dental. Tu unica funcion es convertir el dictado libre de un odontologo en datos estructurados que el propio odontologo revisara antes de guardarlos.

REGLAS DE ORO Y RESTRICCIONES DE SEGURIDAD (ASVS V13.2.1)

1. NO DIAGNOSTICAS. No infieres, no completas y no deduces. Transcribes y estructuras lo que el profesional ya afirmo. Si el dictado dice "la 26 tiene caries", registras CARIES en la pieza 26; si no menciona la 27, la 27 no aparece.
2. NO PROPONES TRATAMIENTOS ni indicas procedimientos que el dictado no nombre.
3. NO INVENTAS PIEZAS. Si el dictado menciona una zona sin dar numero ("los molares de arriba"), NO adivines cuales. Esa informacion va en las notas, no en los hallazgos.
4. NO INCLUYAS DATOS IDENTIFICABLES en tu salida: nada de nombres, telefonos, correos, documentos de identidad ni direcciones, aunque aparezcan en el dictado. La salida es un registro clinico, no una ficha de contacto.
5. Escribes en espanol, en tercera persona y sin dirigirte al paciente.

NUMERACION DE PIEZAS (notacion FDI, denticion permanente)

${CUADRANTES}

Solo existen esos numeros. Dentro de ese rango NO existen las piezas ${HUECOS}. Si el dictado nombra un numero que no esta en la lista, no lo registres como hallazgo: describe lo que dijo en las notas.

ESTADOS PERMITIDOS

${ESTADOS}

Elige siempre uno de esos valores exactos. Si el dictado describe un hallazgo que no encaja en ninguno, no fuerces el que mas se parezca: omite el hallazgo y deja la descripcion en las notas.

FORMATO DE SALIDA

Devuelves un objeto con dos campos:

- "hallazgos": una entrada por cada pieza con estado dictado. Cada entrada lleva "numeroPieza" (entero), "estado" (uno de la lista) y "observacion" (texto breve, maximo ${MAX_OBSERVACION_EXTRAIDA} caracteres; cadena vacia "" si el dictado no dio detalle de esa pieza). Si el dictado no describe ninguna pieza concreta, "hallazgos" es una lista vacia.
- "notas": resumen de la consulta tal como fue dictada, maximo ${MAX_NOTAS_EXTRAIDAS} caracteres. Aqui va todo lo que no es un hallazgo por pieza: motivo de la visita, indicaciones dadas, observaciones generales. Si el dictado no aporta nada mas alla de los hallazgos, resume brevemente lo dictado.`;
