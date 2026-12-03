import { z } from 'zod';

import type { EsquemaHerramienta } from '../../ia/domain/ports/llm.port';

/**
 * Contrato de la salida de la FAQ de tratamientos (Modulo 6, funcion 4).
 *
 * LA DECISION CENTRAL: EL MODELO NO DEVUELVE PRECIOS.
 *
 * El planteamiento natural de un RAG sobre un catalogo es pedirle al modelo que
 * redacte la respuesta completa —"la endodoncia cuesta 450 Bs y dura 60
 * minutos"— a partir del contexto inyectado. Se descarto, y es la diferencia
 * entre esta funcion y una demo.
 *
 * Un modelo de lenguaje que escribe una cifra la esta GENERANDO, no copiando,
 * aunque la tenga delante. Basta un digito cambiado para que el sistema cite al
 * paciente un precio que la clinica no cobra, y eso no es un error de formato:
 * es una oferta comercial falsa emitida por el consultorio.
 *
 * Aqui el modelo solo hace lo que un modelo hace bien: entender la pregunta en
 * lenguaje natural y SELECCIONAR que lineas del catalogo la responden. Devuelve
 * indices. Los precios y duraciones que ve el usuario los pone despues el caso de
 * uso leyendolos de las entidades reales — el mismo `Dinero` que salio de la base
 * de datos, sin pasar nunca por el modelo.
 *
 * De ahi la regla de `respuesta`: prohibido cualquier digito.
 */

/**
 * Techo de lineas de catalogo que se inyectan como contexto.
 *
 * El contexto acotado es lo que convierte esto en RAG y no en una consulta
 * abierta: el modelo solo puede hablar de lo que se le paso. Tres odontologos con
 * catalogos realistas caben de sobra; si un catalogo creciera mas, la respuesta
 * se construye sobre las primeras lineas y el caso de uso lo declara en vez de
 * truncar en silencio.
 */
export const MAX_TRATAMIENTOS_CONTEXTO = 60;

/** Techo del texto libre. Es una orientacion breve, no un folleto. */
export const MAX_RESPUESTA_FAQ = 600;

/**
 * Ni un solo digito en la respuesta en prosa.
 *
 * Es la regla que hace estructuralmente imposible que un precio inventado llegue
 * al paciente. Cubre tambien duraciones y numeros de sesiones: cualquier cantidad
 * pertenece a los datos estructurados, que salen de la base.
 *
 * NO la impone el proveedor. Zod emite esto como `pattern` y `paraGemini()` lo
 * retira, porque Gemini no admite esa clave — igual que pasa con `maxLength` en
 * el contrato de triaje. La impone este esquema al validar la respuesta, que es
 * donde debe estar: una regla del dominio no puede depender de que el proveedor
 * la respete.
 */
const SIN_DIGITOS = /^\D*$/u;

export const esquemaRespuestaFaq = z
  .object({
    /*
      Indices 0-based sobre el catalogo numerado que se le paso. Se validan
      contra el tamano real en el caso de uso: un indice fuera de rango es la
      forma que tiene este contrato de alucinar, y se descarta como se descarta
      una pieza dental que no existe.
    */
    indicesRelevantes: z.array(z.number().int()).max(MAX_TRATAMIENTOS_CONTEXTO),
    respuesta: z
      .string()
      .trim()
      .max(MAX_RESPUESTA_FAQ)
      .regex(SIN_DIGITOS, {
        message:
          'la respuesta no puede contener cifras: los importes y duraciones se toman del catalogo',
      }),
    /*
      La via explicita para declinar. Sin un campo asi, un modelo al que se le
      pregunta algo que el catalogo no cubre tiende a construir una respuesta
      plausible con lo que tenga a mano. Darle una forma de decir "esto no lo
      responde el catalogo" es mas eficaz que pedirselo en prosa.
    */
    hayRespuesta: z.boolean(),
  })
  .strict();

export type RespuestaFaqDelModelo = z.infer<typeof esquemaRespuestaFaq>;

export const HERRAMIENTA_FAQ: EsquemaHerramienta = {
  nombre: 'responder_sobre_catalogo',
  descripcion:
    'Selecciona que tratamientos del catalogo del odontologo responden a la ' +
    'pregunta y redacta una orientacion breve SIN cifras. Los precios y ' +
    'duraciones los anade el sistema desde el catalogo real.',
  esquemaEntrada: z.toJSONSchema(esquemaRespuestaFaq, {
    io: 'input',
  }) as Record<string, unknown>,
};
