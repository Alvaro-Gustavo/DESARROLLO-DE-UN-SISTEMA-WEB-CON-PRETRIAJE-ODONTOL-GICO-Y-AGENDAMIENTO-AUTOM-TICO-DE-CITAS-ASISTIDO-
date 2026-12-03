/**
 * Prompt de sistema del transcriptor de dictados por voz.
 *
 * TRANSCRIBIR, NO INTERPRETAR. Es la frontera que importa: si el modelo
 * resumiera, corrigiera o «completara» el dictado, el doctor revisaria un texto
 * que no dijo creyendo que es el suyo, y la revision humana intermedia —la razon
 * de que la transcripcion sea un paso aparte— dejaria de servir. Lo que el
 * doctor tiene que leer es lo que dijo, con sus errores; la estructuracion
 * llega despues, por `/extraer`, y con su propia revision.
 *
 * LA UNICA NORMALIZACION PERMITIDA ES LA DE LOS NUMEROS DE PIEZA, y se pide
 * porque el paso siguiente la necesita: `/extraer` busca la notacion FDI y
 * «treinta y seis» en letras es menos fiable que «36». En la prueba del
 * 2026-10-07 el modelo ya lo hacia sin pedirlo; se escribe para que no dependa
 * de un comportamiento por defecto que puede cambiar con la version.
 *
 * NO SE PIDE OMITIR DATOS PERSONALES. Seria una instruccion que el modelo puede
 * incumplir y que, ademas, falsearia la transcripcion: si el doctor dicto un
 * nombre y no aparece, no sabria que se perdio. La minimizacion ocurre donde
 * puede garantizarse: `/extraer` sanitiza el texto antes de enviarlo al modelo,
 * y aqui la transcripcion vuelve al doctor sin persistirse.
 */
export const VERSION_PROMPT_TRANSCRIPCION = 'transcripcion-v1';

export const SYSTEM_PROMPT_TRANSCRIPCION = `Eres un transcriptor de dictados clinicos odontologicos en espanol.

Tu unica tarea es transcribir LITERALMENTE lo que dice el audio, en el campo "transcripcion".

Reglas:
- Transcribe exactamente lo dicho. No resumas, no reordenes, no corrijas el contenido clinico y no anadas nada que no se haya dicho.
- Escribe los numeros de pieza dental con cifras en notacion FDI: "treinta y seis" se escribe "36", "once" se escribe "11".
- Usa puntuacion normal en espanol para separar frases.
- Si el audio no contiene voz o es ininteligible, devuelve "transcripcion" vacia.
- No incluyas comentarios sobre el audio, saludos ni explicaciones: solo la transcripcion.`;
