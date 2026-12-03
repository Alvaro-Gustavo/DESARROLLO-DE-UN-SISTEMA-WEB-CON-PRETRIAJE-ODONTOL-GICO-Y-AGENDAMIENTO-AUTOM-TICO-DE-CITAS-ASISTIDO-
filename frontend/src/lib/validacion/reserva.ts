/**
 * Reglas de la reserva del paciente, como funciones puras.
 *
 * VIVEN FUERA DE LOS COMPONENTES a proposito, y es lo que hace esta parte
 * verificable: los 54 componentes del frontend no tienen pruebas de render, pero
 * estas reglas si, porque no dependen de React ni de la red. Es el mismo criterio
 * que `lib/validacion/jornada.ts` de la fase 3.
 *
 * NINGUNA DE ESTAS FUNCIONES AUTORIZA NADA. Calculan lo que la pantalla debe
 * mostrar y deshabilitan lo que no tiene sentido pulsar; la regla la impone el
 * backend. Si alguna discrepara, la peticion seria rechazada — lo que se evita es
 * ofrecer al paciente algo que acabaria en un error que no entiende.
 */

/** RN-06: el adelanto es el 30% del precio base. */
export const PORCENTAJE_DE_ADELANTO = 30;

/**
 * RN-03 / RN-05: no se oferta un hueco que empiece dentro de las proximas 2 h.
 *
 * El backend lo aplica en dos sitios —la rejilla no lo oferta y la retencion no
 * deja reservarlo— asi que la pantalla no tiene por que filtrar nada. Esta
 * constante existe para poder EXPLICARLO: cuando un dia no tiene huecos, la
 * diferencia entre «el doctor no trabaja hoy» y «ya es tarde para hoy» es lo que
 * decide si el paciente se va o prueba mañana.
 */
export const ANTICIPACION_MINIMA_MINUTOS = 120;

/**
 * El 30% de un precio decimal, redondeado AL ALZA al centavo.
 *
 * ESPEJO DEL CALCULO DEL SERVIDOR, y el redondeo tiene que coincidir. Si aqui se
 * redondeara a la baja, la pantalla anunciaria «adelanto: 30.00» y recepcion
 * cobraria 30.01: un centavo de diferencia que no rompe nada tecnico pero que, en
 * una defensa, es la pregunta incomoda de por que la interfaz y el libro no dicen
 * lo mismo.
 *
 * ARITMETICA EN CENTAVOS ENTEROS, nunca con flotantes. `150.00 * 0.3` da
 * 45.00000000000001 en JavaScript; sobre centavos enteros no hay error que
 * arrastrar. Es la misma razon por la que el backend tiene un value object
 * `Dinero` en vez de usar `number`.
 *
 * Devuelve `null` si la cadena no es un decimal valido: es lo que llega de la API
 * y no se da por bueno. Un `NaN` propagado a la pantalla se ve como «Bs NaN».
 */
export function adelantoDe(precioBase: string): string | null {
  const limpio = precioBase.trim();

  if (!/^\d+(\.\d{1,2})?$/u.test(limpio)) {
    return null;
  }

  const [entera, decimal = ''] = limpio.split('.');
  const centavos =
    BigInt(entera) * 100n + BigInt(decimal.padEnd(2, '0').slice(0, 2));

  // Division entera hacia arriba: ceil(a/b) == (a + b - 1) / b.
  const adelanto = (centavos * BigInt(PORCENTAJE_DE_ADELANTO) + 99n) / 100n;

  return `${adelanto / 100n}.${(adelanto % 100n).toString().padStart(2, '0')}`;
}

/**
 * Fin de la cita a partir del inicio y la duracion del tratamiento.
 *
 * EL BACKEND NO LO DERIVA, lo acepta tal cual: una franja mal calculada se guarda
 * sin error y el paciente ocuparia media hora de mas —o de menos— en la agenda de
 * un profesional. Por eso el calculo esta aqui, en un unico sitio con prueba, y no
 * repetido dentro de un componente.
 */
export function finDeLaReserva(inicioIso: string, duracionMinutos: number): string {
  return new Date(
    new Date(inicioIso).getTime() + duracionMinutos * 60_000,
  ).toISOString();
}

/**
 * Cuanto queda de un plazo de retencion, en minutos. Negativo si ya vencio.
 *
 * SE COMPARA CONTRA EL RELOJ DEL NAVEGADOR, que es una limitacion que hay que
 * nombrar: un reloj local adelantado mostrara menos tiempo del que hay. No es
 * grave porque el plazo real lo decide el servidor y el barrido actua sobre la
 * base, no sobre lo que la pantalla crea; lo que se muestra es orientativo.
 * Tratarlo como autoridad seria el error.
 */
export function minutosRestantesDe(
  reservaExpiraEn: string,
  ahora: Date = new Date(),
): number {
  return Math.floor(
    (new Date(reservaExpiraEn).getTime() - ahora.getTime()) / 60_000,
  );
}

/**
 * El plazo en palabras, para decirselo al paciente.
 *
 * NO MUESTRA UNA HORA ABSOLUTA como dato principal. «Hasta las 18:42» obliga a
 * restar mentalmente; «le quedan 2 h 15 min» es la informacion que mueve a actuar.
 * La hora exacta la muestra el componente como dato secundario.
 */
export function plazoEnPalabras(minutos: number): string {
  if (minutos <= 0) {
    return 'El plazo ya vencio';
  }

  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;

  if (horas === 0) {
    return `Le quedan ${resto} min`;
  }

  return resto === 0
    ? `Le quedan ${horas} h`
    : `Le quedan ${horas} h ${resto} min`;
}

/**
 * Las fechas que la pantalla ofrece para buscar hueco, en formato de calendario.
 *
 * EMPIEZA HOY Y NO MAÑANA. Podria parecer mas limpio empezar mañana —hoy casi
 * siempre quedan pocas horas utiles por la anticipacion de 2 h— pero esconder hoy
 * quitaria el hueco de esta tarde a quien lo necesita. Si no queda ninguno, la
 * rejilla lo dice con su motivo.
 *
 * `toISOString` NO SIRVE AQUI: convierte a UTC y en Bolivia (UTC−4) eso adelanta
 * la fecha a partir de las 20:00 locales, de modo que a las 21:00 del lunes la
 * pantalla ofreceria el martes como «hoy». Se construye a mano con los
 * componentes locales.
 */
export function fechasOfrecidas(dias: number, hoy: Date = new Date()): string[] {
  const fechas: string[] = [];

  for (let i = 0; i < dias; i += 1) {
    const dia = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + i);

    fechas.push(
      `${dia.getFullYear()}-${String(dia.getMonth() + 1).padStart(2, '0')}-${String(
        dia.getDate(),
      ).padStart(2, '0')}`,
    );
  }

  return fechas;
}

/**
 * Por que un dia no tiene huecos, dicho al paciente.
 *
 * EL MOTIVO IMPORTA MAS QUE LA AUSENCIA. «No hay horarios disponibles» deja al
 * paciente sin saber si insistir mañana, probar otro profesional o llamar. Cada
 * uno de estos cinco motivos lleva a una accion distinta, y el backend los
 * distingue precisamente para que la interfaz pueda decirlo.
 */
export const MOTIVO_EN_PALABRAS: Record<string, string> = {
  FUERA_DE_JORNADA: 'El profesional no atiende este dia.',
  CERRADO_POR_EXCEPCION: 'La clinica esta cerrada este dia.',
  AGENDA_COMPLETA: 'No quedan horarios libres este dia.',
  ANTICIPACION_INSUFICIENTE:
    'Ya es tarde para reservar hoy: se necesitan 2 horas de anticipacion. Pruebe otro dia.',
  DURACION_NO_CABE:
    'El tratamiento elegido no cabe en los horarios que quedan libres este dia.',
};
