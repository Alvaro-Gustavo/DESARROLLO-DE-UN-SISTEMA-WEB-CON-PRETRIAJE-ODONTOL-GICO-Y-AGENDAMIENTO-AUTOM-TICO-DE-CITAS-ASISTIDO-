/**
 * Dias de la semana laboral (RN-02).
 *
 * Enum propio del dominio, NO el de @prisma/client. Mismo criterio que
 * RolUsuario y EstadoCita: la capa de negocio no depende de un tipo generado por
 * el ORM, y el mapeo vive en el repositorio, que es la frontera. Un test de
 * arquitectura vigila que no diverjan.
 *
 * POR QUE UN ENUM Y NO UN ENTERO. Un `2` no dice si cuenta desde el domingo
 * —convencion de `Date.getDay()` en JavaScript— o desde el lunes, que es la
 * convencion ISO-8601 y la que usa el consultorio. Esa ambiguedad se resuelve
 * mal una sola vez y queda mal para siempre, desplazando toda la jornada un dia.
 * Con nombres no hay nada que interpretar.
 *
 * El orden replica el del enum `dia_semana` de la migracion, que empieza en
 * lunes.
 */
export enum DiaSemana {
  LUNES = 'LUNES',
  MARTES = 'MARTES',
  MIERCOLES = 'MIERCOLES',
  JUEVES = 'JUEVES',
  VIERNES = 'VIERNES',
  SABADO = 'SABADO',
  DOMINGO = 'DOMINGO',
}

/** Los siete dias en orden de semana, empezando en lunes. */
export const DIAS_DE_LA_SEMANA: readonly DiaSemana[] = [
  DiaSemana.LUNES,
  DiaSemana.MARTES,
  DiaSemana.MIERCOLES,
  DiaSemana.JUEVES,
  DiaSemana.VIERNES,
  DiaSemana.SABADO,
  DiaSemana.DOMINGO,
];

/**
 * Dia de la semana de una fecha, en el huso del consultorio.
 *
 * `Date.getUTCDay()` devuelve 0 para domingo, asi que la tabla se indexa con ese
 * origen y NO con `DIAS_DE_LA_SEMANA`, que empieza en lunes. Mezclar ambos
 * ordenes es precisamente el error que el enum evita, y por eso la conversion
 * esta en un unico sitio.
 *
 * IMPORTANTE: recibe una fecha YA expresada en la zona del consultorio. Esta
 * funcion no convierte husos; si se le pasa un instante UTC crudo, una cita de
 * las 21:00 del lunes en La Paz cae en martes UTC y la jornada consultada seria
 * la del dia equivocado. La conversion de huso es responsabilidad de quien
 * construye la fecha, y vive en el modulo de disponibilidad.
 *
 * @param fechaEnZonaLocal fecha cuyos componentes UTC ya representan la hora
 *   local del consultorio.
 * @returns el dia de la semana correspondiente.
 */
export const diaSemanaDe = (fechaEnZonaLocal: Date): DiaSemana => {
  const DESDE_DOMINGO: readonly DiaSemana[] = [
    DiaSemana.DOMINGO,
    DiaSemana.LUNES,
    DiaSemana.MARTES,
    DiaSemana.MIERCOLES,
    DiaSemana.JUEVES,
    DiaSemana.VIERNES,
    DiaSemana.SABADO,
  ];

  return DESDE_DOMINGO[fechaEnZonaLocal.getUTCDay()];
};
