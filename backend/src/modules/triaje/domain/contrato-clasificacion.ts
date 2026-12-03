import { z } from 'zod';

import type { EsquemaHerramienta } from '../../ia/domain/ports/llm.port';

/**
 * Contrato de la salida del clasificador de triaje.
 *
 * POR QUE ZOD AQUI, Y SOLO AQUI
 *
 * El resto del backend valida entradas HTTP con class-validator y el
 * ValidationPipe global; eso no cambia. Zod entra en un sitio donde
 * class-validator no encaja: la respuesta del modelo NO es una peticion HTTP,
 * no pasa por ningun pipe y llega como `unknown`.
 *
 * Ademas resuelve una duplicacion real. La API necesita un JSON Schema para
 * definir la herramienta, y el dominio necesita validar lo que vuelve. Escritos
 * por separado, se desincronizan en cuanto alguien añade un campo. Con
 * `z.toJSONSchema()` **el esquema es uno solo** y las dos cosas se derivan de el.
 *
 * LO QUE ESTE ESQUEMA NO SUSTITUYE
 *
 * Valida forma, no verdad. Que `urgencia` sea "ALTA" no significa que la
 * clasificacion sea correcta; significa que es expresable. La correccion se
 * evalua despues, cruzando `triaje_sesiones` con las citas que originaron —
 * para eso existe `citas.triaje_sesion_id`.
 */

/**
 * Vocabulario cerrado, alineado 1:1 con el enum `especialidad_sugerida` de
 * PostgreSQL. Si estos dos se separan, la fila se rechaza al insertarse.
 *
 * DIFERENCIA CON LA PROPUESTA ORIGINAL, anotada a proposito: la lista sugerida
 * decia "Cirugia maxilofacial". Se usa CIRUGIA_ORAL porque es el alcance real de
 * una clinica dental —la maxilofacial es una especialidad medico-quirurgica
 * distinta, y ofertarla sin tenerla derivaria pacientes a un servicio que la
 * clinica no presta—.
 */
export const ESPECIALIDADES_SUGERIBLES = [
  'ODONTOLOGIA_GENERAL',
  'ENDODONCIA',
  'PERIODONCIA',
  'ORTODONCIA',
  'CIRUGIA_ORAL',
  'ODONTOPEDIATRIA',
  'PROTESIS',
  'ESTETICA_DENTAL',
] as const;

export const NIVELES_URGENCIA = ['BAJA', 'MEDIA', 'ALTA'] as const;

/** Techo del texto libre. Ver la nota de mas abajo sobre por que hay techo. */
export const MAX_RAZONAMIENTO = 400;

export const esquemaClasificacion = z
  .object({
    urgencia: z.enum(NIVELES_URGENCIA),
    especialidadSugerida: z.enum(ESPECIALIDADES_SUGERIBLES),
    /*
      UNICO campo de texto libre, y por tanto el unico sitio por el que un
      diagnostico podria colarse: los otros dos son enums y lo hacen
      estructuralmente inexpresable.

      El techo de longitud no es cosmetico. Un razonamiento largo deja de ser
      una orientacion y empieza a parecer un informe clinico, que es justo lo
      que el limite del sistema prohibe. Ademas se persiste en una tabla
      append-only: lo que entre ahi no se puede recortar despues.
    */
    razonamientoOrientativo: z.string().trim().min(1).max(MAX_RAZONAMIENTO),
  })
  /*
    `.strict()`: si el modelo añade un campo que no pedimos, se rechaza. Es el
    equivalente del `forbidNonWhitelisted: true` que el ValidationPipe global
    aplica a las entradas HTTP, y responde al mismo criterio — un campo que
    nadie declaro no se guarda "por si acaso".
  */
  .strict();

export type ClasificacionDeTriaje = z.infer<typeof esquemaClasificacion>;

/**
 * Definicion de la herramienta que se envia a la API, derivada del esquema.
 *
 * `io: 'input'` porque el modelo va a ESCRIBIR este objeto: Zod genera un
 * JSON Schema distinto para entrada y salida cuando hay transformaciones, y el
 * que necesita la herramienta es el de entrada.
 */
export const HERRAMIENTA_TRIAJE: EsquemaHerramienta = {
  nombre: 'registrar_triaje',
  descripcion:
    'Registra la clasificacion administrativa de urgencia y la especialidad orientativa sugerida para agendar la cita. No es un diagnostico.',
  esquemaEntrada: z.toJSONSchema(esquemaClasificacion, {
    io: 'input',
  }) as Record<string, unknown>,
};
