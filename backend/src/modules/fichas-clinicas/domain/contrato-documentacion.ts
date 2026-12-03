import { z } from 'zod';

import type { EsquemaHerramienta } from '../../ia/domain/ports/llm.port';
import { EstadoPieza } from './value-objects/estado-pieza.vo';

/**
 * Contrato de la salida del extractor de documentacion clinica (Modulo 6,
 * funcion 2).
 *
 * MISMO REPARTO QUE EN TRIAJE: class-validator valida lo que entra por HTTP, Zod
 * valida lo que devuelve el modelo — que no es una peticion HTTP, no pasa por
 * ningun pipe y llega como `unknown`. Y por la misma razon practica: la API
 * necesita un JSON Schema y el dominio necesita un validador; con
 * `z.toJSONSchema()` hay UNA definicion y ambos se derivan de ella.
 *
 * LO QUE ESTE ESQUEMA DELIBERADAMENTE NO HACE
 *
 * No declara la regla FDI. Podria: `minimum: 11, maximum: 48` es expresable en
 * JSON Schema y Gemini lo admite. Seria exactamente el hallazgo H-07 otra vez —
 * la regla FDI no es un rango continuo, y re-enunciarla de forma simplificada en
 * un segundo sitio es lo que produjo aquel bug—. Aqui el esquema solo exige un
 * entero; quien decide si 29 es una pieza dental es `NumeroPieza.crear()`, que
 * es la unica definicion de la notacion en todo el sistema.
 */

/**
 * Techo de hallazgos por dictado.
 *
 * Son las 32 piezas permanentes: un dictado no puede describir mas piezas de las
 * que tiene una boca. El limite lo impone la anatomia, no el rendimiento — mismo
 * criterio por el que `odontogramaVigente` es la unica lectura del sistema que no
 * se pagina.
 */
export const MAX_HALLAZGOS = 32;

/**
 * Techo de la observacion por pieza. Corto a proposito, igual que en
 * RegistrarEstadoPiezaDto: `odontograma_piezas.observacion` es TEXT en claro, no
 * BYTEA cifrado. Un limite corto empuja a usarlo para lo que es —"cara distal",
 * "fractura cervical"— y no como un segundo diagnostico sin cifrar.
 */
export const MAX_OBSERVACION_EXTRAIDA = 200;

/** Techo de las notas. Ver la nota de `notas` sobre por que hay techo. */
export const MAX_NOTAS_EXTRAIDAS = 1000;

export const esquemaHallazgo = z
  .object({
    /*
      Entero y nada mas. La notacion FDI la valida NumeroPieza; ver la nota de
      cabecera sobre H-07.
    */
    numeroPieza: z.number().int(),
    /*
      Derivado del enum del dominio, no de una lista escrita a mano: si manana se
      anadiera un estado, el vocabulario que se envia al modelo cambiaria con el.
    */
    estado: z.enum(EstadoPieza),
    /*
      CADENA, NUNCA NULL NI AUSENTE, y la cadena vacia significa "sin
      observacion".

      La alternativa natural —`nullable()` u `optional()`— obliga a que el JSON
      Schema exprese un tipo nulo o un campo no requerido, y el soporte de ambos
      varia entre proveedores. Con una cadena siempre presente el contrato es el
      mismo en cualquier proveedor y la normalizacion a null se hace en el
      dominio, que es donde ya vive esa regla para las fichas.
    */
    observacion: z.string().trim().max(MAX_OBSERVACION_EXTRAIDA),
  })
  .strict();

export const esquemaDocumentacion = z
  .object({
    hallazgos: z.array(esquemaHallazgo).max(MAX_HALLAZGOS),
    /*
      Resumen estructurado del dictado. Se llama `notas` y NO `diagnostico`
      porque el modelo no diagnostica: ver la nota de cabecera del prompt. El
      campo `diagnostico` de la ficha lo escribe el doctor al confirmar, y este
      esquema no tiene forma de rellenarlo.

      Hay techo porque acaba en una tabla append-only: lo que entre ahi no se
      puede recortar despues.
    */
    notas: z.string().trim().max(MAX_NOTAS_EXTRAIDAS),
  })
  /*
    `.strict()`: un campo que nadie declaro no se guarda "por si acaso". Es el
    equivalente del `forbidNonWhitelisted: true` del ValidationPipe global.
  */
  .strict();

export type HallazgoExtraido = z.infer<typeof esquemaHallazgo>;
export type DocumentacionExtraida = z.infer<typeof esquemaDocumentacion>;

/**
 * Definicion de la herramienta que se envia a la API, derivada del esquema.
 *
 * `io: 'input'` porque el modelo va a ESCRIBIR este objeto: Zod genera un JSON
 * Schema distinto para entrada y salida cuando hay transformaciones —aqui las
 * hay, los `.trim()`— y el que necesita la herramienta es el de entrada.
 */
export const HERRAMIENTA_DOCUMENTACION: EsquemaHerramienta = {
  nombre: 'estructurar_documentacion_clinica',
  descripcion:
    'Estructura el dictado del odontologo en hallazgos por pieza dental y notas ' +
    'de la consulta. Son CANDIDATOS para que el profesional los revise; no se ' +
    'guardan sin su confirmacion y no constituyen un diagnostico.',
  esquemaEntrada: z.toJSONSchema(esquemaDocumentacion, {
    io: 'input',
  }) as Record<string, unknown>,
};
