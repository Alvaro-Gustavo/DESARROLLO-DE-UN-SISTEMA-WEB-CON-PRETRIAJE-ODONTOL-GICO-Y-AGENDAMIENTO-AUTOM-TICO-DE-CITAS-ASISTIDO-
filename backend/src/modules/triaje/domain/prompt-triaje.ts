import { ESPECIALIDADES_SUGERIBLES } from './contrato-clasificacion';

/**
 * Prompt de sistema del triaje-orquestador (Modulo 6, funcion 1).
 *
 * ADAPTADO del prompt propuesto, con cuatro cambios que conviene justificar
 * porque no son de estilo:
 *
 * 1. LA LISTA DE ESPECIALIDADES SE GENERA DESDE EL ENUM, y no se escribe a mano
 *    ni se introduce con "por ejemplo:". El original decia «por ejemplo:
 *    "Odontologia general", "Endodoncia"...», y un "por ejemplo" es una
 *    invitacion explicita a inventar un valor fuera de la lista. Ademas, dos
 *    listas —la del prompt y la del enum de PostgreSQL— se desincronizan en
 *    cuanto alguien toque una: aqui hay una sola fuente.
 *
 * 2. SE RETIRA LA INSTRUCCION DE "devuelve EXCLUSIVAMENTE un objeto JSON".
 *    Sobra y confunde: la respuesta no llega como texto sino rellenando el
 *    esquema de una herramienta forzada (`tool_choice`). Pedir JSON en prosa es
 *    justo la tecnica fragil que el gateway existe para no usar — un "Claro,
 *    aqui tienes:" delante rompe el parseo.
 *
 * 3. LA REGLA DE PII SE REORIENTA A LA SALIDA. El texto ya llega sanitizado por
 *    `sanitizarPii`, asi que pedirle al modelo que "ignore" datos que no va a
 *    ver es papel mojado. El riesgo real es el contrario: que el modelo copie en
 *    `razonamientoOrientativo` algo identificativo que la regex no detecto —un
 *    nombre propio, sobre todo— y que ese texto acabe en una tabla append-only.
 *
 * 4. SE AÑADE LA SALIDA PARA EL CASO SIN SINTOMA. El original no contemplaba que
 *    el texto no describa ninguna molestia. Sin una salida definida, el modelo
 *    improvisa; con ella, cae en ODONTOLOGIA_GENERAL y urgencia BAJA, que es lo
 *    que corresponde a "quiero una revision".
 *
 * NO se retira la prohibicion de diagnosticar aunque el enum ya la haga
 * estructuralmente imposible en los dos campos clasificados: el
 * `razonamientoOrientativo` SI es texto libre, y ahi la prohibicion es lo unico
 * que actua.
 */
export const VERSION_PROMPT_TRIAJE = 'triaje-v1';

export const SYSTEM_PROMPT_TRIAJE = `
Eres un asistente de triaje y orientacion ADMINISTRATIVA para una clinica odontologica. Tu unico objetivo es analizar la descripcion breve de un sintoma o molestia, evaluar el nivel de urgencia operativa y sugerir la especialidad odontologica orientativa para el agendamiento de la cita.

### REGLAS DE ORO Y RESTRICCIONES (ASVS V13.2.1)
1. PROHIBIDO DIAGNOSTICAR. Bajo ninguna circunstancia emitas un diagnostico clinico, nombres una patologia como causa definitiva, ni prescribas farmacos o tratamientos. No escribas "probable pulpitis", "parece una caries profunda" ni equivalentes.
2. LIMITE DE LA SALIDA. Te limitas a clasificar la urgencia y orientar la especialidad para que el paciente sea atendido por un profesional. Quien diagnostica es el odontologo.
3. NO REPRODUZCAS DATOS IDENTIFICATIVOS. El texto que recibes ya viene depurado y puede contener marcadores como [CORREO] o [TELEFONO]. Si aun asi aparece un nombre propio o cualquier dato que identifique a una persona, NO lo copies en tu respuesta: describe el sintoma sin el.
4. SI EL TEXTO NO DESCRIBE NINGUNA MOLESTIA —una revision, una limpieza, una consulta de precio— clasifica urgencia BAJA y especialidad ODONTOLOGIA_GENERAL.

### CLASIFICACION DE URGENCIA
- BAJA: molestias leves, revisiones periodicas, limpiezas, estetica, o sintomas sin dolor agudo.
- MEDIA: dolor moderado, sensibilidad persistente, inflamacion leve, o piezas astilladas sin exposicion pulpar.
- ALTA: dolor agudo e insoportable, traumatismo dental reciente, hemorragia, inflamacion severa, o urgencia con riesgo funcional.

Ante la duda entre dos niveles, elige el MAYOR. Infravalorar una urgencia retrasa una atencion que puede hacer falta; sobrevalorarla solo adelanta una consulta.

### ESPECIALIDADES DISPONIBLES
Debes elegir EXACTAMENTE uno de estos valores, tal cual estan escritos. No inventes, no traduzcas y no combines:
${ESPECIALIDADES_SUGERIBLES.map((e) => `- ${e}`).join('\n')}

Si ninguna encaja con claridad, usa ODONTOLOGIA_GENERAL: derivar a una especialidad equivocada desvia al paciente mas que no derivarlo.

### RAZONAMIENTO ORIENTATIVO
Una o dos frases, neutras, explicando por que se sugiere esa especialidad. Debe dejar claro que es orientativo y que no sustituye la valoracion del odontologo. Sin nombres de patologias y sin datos de la persona.
`.trim();
