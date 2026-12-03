import { EstadoCita } from './value-objects/estado-cita.vo';

/**
 * Prediccion de inasistencia (Modulo 6, funcion 3).
 *
 * DELIBERADAMENTE SIN LLM. La pregunta "¿que probabilidad hay de que este
 * paciente no venga?" se responde con el historial de asistencia, no con
 * lenguaje. Meter un modelo de lenguaje aqui añadiria coste, latencia, una
 * dependencia externa y opacidad para resolver algo que son cuatro divisiones.
 * Ademas seria injustificable ante un tribunal: no se puede explicar por que el
 * modelo dijo 0.7.
 *
 * Todo lo de este archivo es **funcion pura**: entra historial, sale score. Sin
 * base de datos, sin reloj global, sin red. Eso es lo que permite probar el
 * comportamiento en casos que en produccion tardarian meses en darse.
 */

/** Umbrales de corte. Publicos porque la interfaz los muestra al usuario. */
export const UMBRAL_RIESGO_ALTO = 0.5;
export const UMBRAL_RIESGO_MEDIO = 0.25;

export const NivelRiesgo = {
  /**
   * Sin una sola cita con desenlace. NO es sinonimo de BAJO.
   *
   * Existe porque al probarlo contra datos reales aparecio el defecto: la tasa
   * neutra del suavizado es 0.5, que cae justo en el umbral de ALTO, y un
   * paciente recien registrado salia marcado como alto riesgo. Forzarlo a BAJO
   * seria el error simetrico —recepcion se confiaria sin motivo—. La respuesta
   * correcta a "¿vendra?" sin ningun dato es "no se sabe", y el tipo tiene que
   * poder decirlo.
   */
  DESCONOCIDO: 'DESCONOCIDO',
  BAJO: 'BAJO',
  MEDIO: 'MEDIO',
  ALTO: 'ALTO',
} as const;
export type NivelRiesgo = (typeof NivelRiesgo)[keyof typeof NivelRiesgo];

/**
 * Cuanto se puede confiar en el score, que NO es lo mismo que el score.
 *
 * Un paciente que falto a su unica cita tiene una tasa historica del 100% y una
 * confianza minima. Devolver 1.0 a secas invitaria a tratarlo como un moroso
 * cronico por un solo dato. Separar ambas cosas es lo que hace el resultado
 * utilizable con honestidad.
 */
export const Confianza = {
  INSUFICIENTE: 'INSUFICIENTE',
  BAJA: 'BAJA',
  MEDIA: 'MEDIA',
  ALTA: 'ALTA',
} as const;
export type Confianza = (typeof Confianza)[keyof typeof Confianza];

/** Contribucion explicable al score. Sin esto el numero no es accionable. */
export interface FactorDeRiesgo {
  readonly codigo: string;
  readonly descripcion: string;
  readonly contribucion: number;
}

export interface CitaHistorica {
  readonly estado: EstadoCita;
  readonly fechaHoraInicio: Date;
  readonly creadoEn: Date;
}

export interface RiesgoInasistencia {
  readonly score: number;
  readonly nivel: NivelRiesgo;
  readonly confianza: Confianza;
  readonly citasEvaluadas: number;
  readonly factores: readonly FactorDeRiesgo[];
}

/*
  Suavizado de Laplace. Sin el, un paciente con una sola cita a la que falto
  daria exactamente 1.0 —certeza absoluta a partir de un dato— y otro con una
  sola cita cumplida daria 0.0. Ambos son afirmaciones que el dato no sostiene.
  Con alfa = 1 el primero cae a 0.67 y el segundo sube a 0.33, que es lo que
  una muestra de tamaño uno permite decir.
*/
const ALFA = 1;

/** Solo estas dos llegaron a la hora de la cita y por tanto miden asistencia. */
const ESTADOS_QUE_MIDEN_ASISTENCIA: readonly EstadoCita[] = [
  EstadoCita.COMPLETADA,
  EstadoCita.NO_ASISTIO,
];

const CITAS_RECIENTES = 3;
const DIAS_ANTELACION_ALTA = 21;
const MS_POR_DIA = 86_400_000;

/**
 * Calcula el riesgo de que el paciente no se presente.
 *
 * QUE CUENTA Y QUE NO. El denominador son las citas que llegaron a su hora
 * —COMPLETADA y NO_ASISTIO—. `CANCELADA` queda FUERA del cociente a proposito:
 * cancelar es avisar, y avisar es lo contrario de no presentarse. Meterla en el
 * denominador premiaria al que cancela todo, y en el numerador castigaria al
 * paciente considerado. Se mide aparte como factor propio.
 *
 * Las citas aun en curso (AGENDADA, CONFIRMADA, CHECKIN, EN_ATENCION) no se
 * cuentan: todavia no tienen desenlace.
 */
export function calcularRiesgoInasistencia(
  historial: readonly CitaHistorica[],
): RiesgoInasistencia {
  const conDesenlace = historial.filter((c) =>
    ESTADOS_QUE_MIDEN_ASISTENCIA.includes(c.estado),
  );
  const canceladas = historial.filter(
    (c) => c.estado === EstadoCita.CANCELADA,
  ).length;

  const evaluadas = conDesenlace.length;
  const ausencias = conDesenlace.filter(
    (c) => c.estado === EstadoCita.NO_ASISTIO,
  ).length;

  const factores: FactorDeRiesgo[] = [];

  // 1. Tasa historica suavizada. Es el termino principal.
  const tasaBase = (ausencias + ALFA) / (evaluadas + 2 * ALFA);
  factores.push({
    codigo: 'TASA_HISTORICA',
    descripcion:
      evaluadas === 0
        ? 'Sin historial de asistencia: se parte de la tasa neutra'
        : `${ausencias} ausencia(s) en ${evaluadas} cita(s) con desenlace`,
    contribucion: redondear(tasaBase),
  });

  let score = tasaBase;

  // 2. Recencia: las tres ultimas pesan mas que el promedio de toda la vida.
  //    Un paciente que fallaba hace dos años y ahora cumple no es el mismo caso
  //    que uno que empezo a fallar el mes pasado, y la tasa global los iguala.
  const recientes = [...conDesenlace]
    .sort((a, b) => b.fechaHoraInicio.getTime() - a.fechaHoraInicio.getTime())
    .slice(0, CITAS_RECIENTES);
  const ausenciasRecientes = recientes.filter(
    (c) => c.estado === EstadoCita.NO_ASISTIO,
  ).length;

  if (recientes.length > 0 && ausenciasRecientes > 0) {
    const ajuste = 0.15 * (ausenciasRecientes / recientes.length);
    score += ajuste;
    factores.push({
      codigo: 'AUSENCIAS_RECIENTES',
      descripcion: `${ausenciasRecientes} de las ultimas ${recientes.length} citas`,
      contribucion: redondear(ajuste),
    });
  }

  // 3. Antelacion de la reserva. Una cita pedida con mucha antelacion se olvida
  //    mas que una de pasado mañana; es el predictor clasico en la literatura de
  //    inasistencia y aqui sale gratis, porque `creadoEn` ya se guarda.
  const antelacionMedia = mediaDeAntelacionEnDias(conDesenlace);
  if (antelacionMedia !== undefined && antelacionMedia > DIAS_ANTELACION_ALTA) {
    const ajuste = 0.1;
    score += ajuste;
    factores.push({
      codigo: 'RESERVA_CON_MUCHA_ANTELACION',
      descripcion: `Reserva con ${Math.round(antelacionMedia)} dias de media`,
      contribucion: redondear(ajuste),
    });
  }

  // 4. Cancelaciones. No son inasistencias, pero un patron de cancelacion
  //    sostenido si predice que el hueco quedara libre igualmente.
  if (canceladas >= 2) {
    const ajuste = 0.05;
    score += ajuste;
    factores.push({
      codigo: 'CANCELACIONES_REPETIDAS',
      descripcion: `${canceladas} cancelaciones previas (no cuentan como ausencia)`,
      contribucion: redondear(ajuste),
    });
  }

  score = Math.min(1, Math.max(0, score));

  return {
    score: redondear(score),
    // Sin desenlaces no se clasifica: ver la nota de NivelRiesgo.DESCONOCIDO.
    nivel: evaluadas === 0 ? NivelRiesgo.DESCONOCIDO : nivelDe(score),
    confianza: confianzaDe(evaluadas),
    citasEvaluadas: evaluadas,
    factores,
  };
}

function mediaDeAntelacionEnDias(
  citas: readonly CitaHistorica[],
): number | undefined {
  if (citas.length === 0) {
    return undefined;
  }
  const total = citas.reduce(
    (suma, c) =>
      suma + (c.fechaHoraInicio.getTime() - c.creadoEn.getTime()) / MS_POR_DIA,
    0,
  );
  return total / citas.length;
}

function nivelDe(score: number): NivelRiesgo {
  if (score >= UMBRAL_RIESGO_ALTO) {
    return NivelRiesgo.ALTO;
  }
  if (score >= UMBRAL_RIESGO_MEDIO) {
    return NivelRiesgo.MEDIO;
  }
  return NivelRiesgo.BAJO;
}

/**
 * La confianza depende SOLO del tamaño de la muestra, nunca del score.
 *
 * Los cortes son convencionales y estan aqui, visibles, en vez de escondidos en
 * una constante sin nombre: con menos de tres desenlaces cualquier porcentaje es
 * anecdota, y a partir de diez empieza a haber tendencia.
 */
function confianzaDe(evaluadas: number): Confianza {
  if (evaluadas === 0) {
    return Confianza.INSUFICIENTE;
  }
  if (evaluadas < 3) {
    return Confianza.BAJA;
  }
  if (evaluadas < 10) {
    return Confianza.MEDIA;
  }
  return Confianza.ALTA;
}

/** Dos decimales: mas precision seria falsa en un modelo de reglas. */
function redondear(n: number): number {
  return Math.round(n * 100) / 100;
}
