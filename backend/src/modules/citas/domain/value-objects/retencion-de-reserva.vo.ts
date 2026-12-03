import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

/**
 * Hasta cuando se retiene la franja de una reserva sin pago confirmado (RN-05).
 *
 * LA REGLA, LITERAL: «24 h o hasta 2 h antes del inicio, lo que ocurra primero».
 * Son dos plazos y gana el mas corto, porque protegen cosas distintas:
 *
 *   - Las 24 h acotan cuanto tiempo puede quedar un hueco bloqueado por alguien
 *     que quiza no pague. Sin ese tope, una reserva de dentro de tres meses
 *     retendria la franja tres meses.
 *   - Las 2 h antes del inicio son el margen que recepcion necesita para
 *     verificar el pago por QR antes de que el paciente llegue. Una reserva que
 *     venciera al empezar la cita no dejaria tiempo de confirmarla.
 *
 * POR QUE ES UN VALUE OBJECT Y NO DOS LINEAS EN EL CASO DE USO. Porque el mismo
 * calculo lo necesitan tres sitios —crear la reserva, extenderla cuando recepcion
 * lo decida, y el barrido que la expira— y porque su caso limite es el que
 * convierte un descuido en una fila invalida: si el plazo saliera en el pasado, la
 * reserva nacería ya vencida, el barrido la expiraria en su siguiente pasada y el
 * paciente veria su hueco desaparecer sin haber hecho nada mal.
 *
 * Ese caso limite se rechaza en `crear`, y al rechazarlo queda impuesta RN-03 —la
 * anticipacion minima de 2 h— sin tener que comprobarla por separado: si faltan
 * menos de 2 h para la cita no hay retencion posible, luego no hay reserva
 * posible. Es la misma frontera que la rejilla de disponibilidad usa para no
 * ofertar el hueco, asi que las dos capas coinciden por construccion y no por
 * duplicar un numero.
 */
export class RetencionDeReserva {
  /** Tope absoluto de la retencion. */
  static readonly MAXIMO_HORAS = 24;

  /**
   * Margen minimo antes del inicio de la cita.
   *
   * Coincide con `CalculadoraDeRejilla.ANTICIPACION_MINIMA_MINUTOS` del modulo de
   * Disponibilidad, y la coincidencia es la regla: son el mismo plazo de RN-03
   * visto desde los dos lados —uno decide que no se oferta, el otro que no se
   * reserva—. NO se importa aquella constante: el dominio de Citas no debe
   * depender del de Disponibilidad, y una prueba vigila que no se separen.
   */
  static readonly MARGEN_ANTES_MINUTOS = 120;

  private static readonly MS_POR_MINUTO = 60_000;

  private constructor(public readonly vence: Date) {}

  /**
   * Plazo de retencion para una cita que empieza en `inicioCita`.
   *
   * @throws ValorInvalidoError si faltan menos de 2 h para el inicio, porque
   *   entonces no existe plazo que no este ya vencido.
   */
  static crear(ahora: Date, inicioCita: Date): RetencionDeReserva {
    const limitePorMargen =
      inicioCita.getTime() -
      RetencionDeReserva.MARGEN_ANTES_MINUTOS * RetencionDeReserva.MS_POR_MINUTO;

    if (limitePorMargen <= ahora.getTime()) {
      throw new ValorInvalidoError(
        `Una reserva necesita al menos ${RetencionDeReserva.MARGEN_ANTES_MINUTOS} minutos de anticipacion: ` +
          'con menos margen no hay plazo de pago que no este ya vencido',
      );
    }

    const limitePorTope =
      ahora.getTime() +
      RetencionDeReserva.MAXIMO_HORAS * 60 * RetencionDeReserva.MS_POR_MINUTO;

    // El mas corto de los dos, que es lo que dice la regla.
    return new RetencionDeReserva(
      new Date(Math.min(limitePorTope, limitePorMargen)),
    );
  }

  /** Mapea una columna existente. NO valida: la fila ya existe. */
  static desdePersistencia(vence: Date): RetencionDeReserva {
    return new RetencionDeReserva(vence);
  }

  /**
   * ¿Ya vencio respecto a este instante?
   *
   * Estricto (`<`), no `<=`: una reserva que vence exactamente ahora todavia no
   * esta vencida. Es la misma convencion semiabierta que usan las bandas y el
   * EXCLUDE — el instante de fin queda fuera —, y mantenerla evita que el barrido
   * y la rejilla discrepen en el borde.
   */
  haVencido(ahora: Date): boolean {
    return this.vence.getTime() < ahora.getTime();
  }

  /** Minutos que quedan de retencion. Negativo si ya vencio. */
  minutosRestantes(ahora: Date): number {
    return Math.floor(
      (this.vence.getTime() - ahora.getTime()) / RetencionDeReserva.MS_POR_MINUTO,
    );
  }
}
