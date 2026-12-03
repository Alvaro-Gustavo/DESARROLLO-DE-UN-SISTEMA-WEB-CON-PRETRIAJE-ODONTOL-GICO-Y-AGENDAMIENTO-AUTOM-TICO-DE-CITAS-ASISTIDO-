import type { DiaSemana, HoraLocal } from '@/types/api';

/**
 * Validacion de la jornada semanal, en el cliente.
 *
 * POR QUE SE VALIDA AQUI SI EL BACKEND YA LO HACE. No es desconfianza del
 * servidor: es que **el mensaje del servidor no llega**. `AllExceptionsFilter`
 * sustituye el detalle de los 409 y 400 por un texto generico —es deuda
 * transversal registrada en la nota de contexto—, asi que un odontologo que envia
 * dos tramos cruzados recibiria «La operacion entra en conflicto con el estado
 * actual del recurso» y no sabria cual corregir.
 *
 * Mientras esa decision siga abierta, la unica forma de que el profesional vea
 * QUE esta mal es detectarlo antes de enviar. El backend sigue siendo la
 * autoridad: esto no lo sustituye, lo adelanta.
 *
 * Son funciones PURAS a proposito. Es lo unico que este frontend tiene probado
 * —los 50 componentes no tienen pruebas— y la regla mas facil de romper de toda
 * la pantalla es la del solapamiento.
 */

/** El paso de la rejilla, en minutos (RN-01). */
export const PASO_REJILLA = 30;

/** Minutos desde medianoche. 1440 = 24:00, admitido solo como cierre. */
export const MINUTO_MAXIMO = 1440;

export const DIAS: readonly DiaSemana[] = [
  'LUNES',
  'MARTES',
  'MIERCOLES',
  'JUEVES',
  'VIERNES',
  'SABADO',
  'DOMINGO',
];

export const ETIQUETA_DIA: Readonly<Record<DiaSemana, string>> = {
  LUNES: 'Lunes',
  MARTES: 'Martes',
  MIERCOLES: 'Miercoles',
  JUEVES: 'Jueves',
  VIERNES: 'Viernes',
  SABADO: 'Sabado',
  DOMINGO: 'Domingo',
};

export interface BandaEditable {
  readonly dia: DiaSemana;
  readonly horaInicio: HoraLocal;
  readonly horaFin: HoraLocal;
}

/**
 * `HH:MM` a minutos desde medianoche, o `null` si no es una hora valida.
 *
 * Devuelve `null` en vez de lanzar porque se llama en cada pulsacion de tecla
 * mientras el usuario escribe, y «todavia incompleto» no es un error.
 *
 * Comprueba `minutos > 59` de forma explicita: sin ese control, `09:75` se
 * convertiria en 615 —las 10:15— y el formulario aceptaria una hora que el
 * usuario nunca escribio.
 */
export function aMinutos(hora: string): number | null {
  const coincidencia = /^(\d{1,2}):(\d{2})$/u.exec(hora.trim());

  if (coincidencia === null) {
    return null;
  }

  const horas = Number(coincidencia[1]);
  const minutos = Number(coincidencia[2]);

  if (minutos > 59) {
    return null;
  }

  const total = horas * 60 + minutos;

  return total >= 0 && total <= MINUTO_MAXIMO ? total : null;
}

export function aHHMM(minutos: number): HoraLocal {
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;

  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Todas las horas de la rejilla, de 00:00 a 24:00. Pobla los selectores. */
export const HORAS_DE_LA_REJILLA: readonly HoraLocal[] = Array.from(
  { length: MINUTO_MAXIMO / PASO_REJILLA + 1 },
  (_, i) => aHHMM(i * PASO_REJILLA),
);

export interface ErrorDeBanda {
  /** Indice en el array de bandas. Permite senalar la fila exacta. */
  readonly indice: number;
  readonly mensaje: string;
}

/**
 * Valida la semana completa y devuelve un error por banda problematica.
 *
 * Devuelve TODOS los errores, no el primero: un odontologo que configura su
 * semana quiere corregirla de una vez, no descubrir un fallo nuevo en cada envio.
 *
 * El orden de las comprobaciones va de lo local a lo global —formato, rejilla,
 * orden, y por ultimo solapamiento—, porque el solapamiento no tiene sentido
 * entre dos bandas de las que una ya es invalida.
 */
export function validarJornada(
  bandas: readonly BandaEditable[],
): readonly ErrorDeBanda[] {
  const errores: ErrorDeBanda[] = [];
  const minutos = bandas.map((b) => ({
    dia: b.dia,
    inicio: aMinutos(b.horaInicio),
    fin: aMinutos(b.horaFin),
  }));

  minutos.forEach((banda, indice) => {
    if (banda.inicio === null || banda.fin === null) {
      errores.push({ indice, mensaje: 'Indique una hora valida en formato HH:MM.' });
      return;
    }
    if (banda.inicio % PASO_REJILLA !== 0 || banda.fin % PASO_REJILLA !== 0) {
      errores.push({
        indice,
        mensaje: `Las horas deben caer en la rejilla de ${PASO_REJILLA} minutos: solo :00 y :30.`,
      });
      return;
    }
    if (banda.inicio === MINUTO_MAXIMO) {
      errores.push({
        indice,
        mensaje: 'Un tramo no puede empezar a las 24:00: no contendria ningun minuto.',
      });
      return;
    }
    if (banda.fin <= banda.inicio) {
      errores.push({
        indice,
        mensaje: 'La hora de fin debe ser posterior a la de inicio.',
      });
    }
  });

  /*
    SOLAPAMIENTO, CON LA MISMA SEMANTICA QUE EL MOTOR.

    Dos intervalos semiabiertos se cruzan si cada uno empieza antes de que termine
    el otro. Es la traduccion exacta de `&&` sobre `int4range(...,'[)')`, que es lo
    que impone `excl_horarios_doctor_sin_solapamiento`. Con esta semantica dos
    tramos contiguos —09:00-12:00 y 12:00-20:00— NO se solapan, que es justo lo que
    hace falta para poder declarar un descanso.

    Solo se comparan bandas del MISMO dia: el EXCLUDE lleva `dia_semana WITH =`.
  */
  const yaConError = new Set(errores.map((e) => e.indice));

  for (let i = 0; i < minutos.length; i += 1) {
    if (yaConError.has(i)) {
      continue;
    }
    for (let j = i + 1; j < minutos.length; j += 1) {
      if (yaConError.has(j) || minutos[i].dia !== minutos[j].dia) {
        continue;
      }

      const a = minutos[i];
      const b = minutos[j];

      if (a.inicio! < b.fin! && b.inicio! < a.fin!) {
        errores.push({
          indice: j,
          mensaje: `Este tramo se cruza con ${aHHMM(a.inicio!)}-${aHHMM(a.fin!)} del mismo dia.`,
        });
      }
    }
  }

  return errores;
}

/** Minutos semanales de atencion. Solo informativo: la cifra que manda es la del backend. */
export function minutosSemanales(bandas: readonly BandaEditable[]): number {
  return bandas.reduce((total, banda) => {
    const inicio = aMinutos(banda.horaInicio);
    const fin = aMinutos(banda.horaFin);

    return inicio === null || fin === null || fin <= inicio
      ? total
      : total + (fin - inicio);
  }, 0);
}

/** `540` -> `9 h 00 min`. Para el resumen de la jornada. */
export function formatearDuracion(totalMinutos: number): string {
  const h = Math.floor(totalMinutos / 60);
  const m = totalMinutos % 60;

  return `${h} h ${String(m).padStart(2, '0')} min`;
}
