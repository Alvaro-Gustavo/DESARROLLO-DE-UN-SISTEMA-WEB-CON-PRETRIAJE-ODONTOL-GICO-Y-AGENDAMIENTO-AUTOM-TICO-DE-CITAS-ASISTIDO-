import {
  RecursoNoEncontradoError,
  ValorInvalidoError,
} from '../../../../shared/domain/errors/domain.error';

/**
 * Errores de dominio del modulo de Disponibilidad.
 *
 * A QUIEN LLEGA CADA MENSAJE, que aqui importa mas que en otros modulos porque
 * este es el primer endpoint de la cadena que el rol PACIENTE puede llamar:
 *
 *   - `RecursoNoEncontradoError` (404) y `ValorInvalidoError` (400) los sustituye
 *     `AllExceptionsFilter` por un texto GENERICO. El detalle va al log del
 *     servidor, localizable por `traceId`.
 *
 * Por eso ninguno de estos mensajes es la via por la que el paciente se enterara
 * de que corrigio mal una fecha: de eso se encarga la validacion del DTO, que
 * responde 400 con el mensaje de class-validator. Estos son la red de seguridad
 * del dominio, y su texto existe para quien lea el log.
 */

/**
 * El doctor cuya disponibilidad se consulta no existe.
 *
 * 404 y NO «lista vacia», aunque la tentacion sea fuerte: devolver una rejilla
 * vacia para un doctor inexistente convertiria el endpoint en un oraculo de
 * identificadores que no distingue «no atiende» de «no existe». Y al contrario de
 * lo que ocurre con la jornada —donde «sin configurar» y «no atiende» se
 * responden igual a proposito—, aqui el consumidor es un formulario de reserva:
 * necesita saber que el profesional que eligio ya no esta.
 *
 * No lleva el identificador en el mensaje: un id en un 404 lo convierte en una
 * confirmacion de que ese registro existe.
 */
export class DoctorDeDisponibilidadNoEncontradoError extends RecursoNoEncontradoError {
  constructor() {
    super('Doctor no encontrado');
  }
}

/**
 * La ventana pedida esta al reves o excede el techo.
 *
 * RN-04 dice que no hay tope de anticipacion para RESERVAR, y este error no lo
 * contradice: lo que se limita es cuantos dias puede pedir UNA consulta, que es
 * una cuestion de coste de la respuesta, no una regla de negocio. Quien quiera
 * mirar seis meses adelante hace varias llamadas.
 *
 * El techo tambien protege RNF-09 (95% de las consultas de disponibilidad en
 * menos de 2 s): sin el, una sola peticion podria pedir diez anos y arrastrar a
 * la mediana con ella.
 */
export class VentanaDeDisponibilidadInvalidaError extends ValorInvalidoError {
  static alReves(): VentanaDeDisponibilidadInvalidaError {
    return new VentanaDeDisponibilidadInvalidaError(
      'La fecha final de la ventana no puede ser anterior a la inicial',
    );
  }

  static demasiadoAncha(
    diasPedidos: number,
    maximo: number,
  ): VentanaDeDisponibilidadInvalidaError {
    return new VentanaDeDisponibilidadInvalidaError(
      `La ventana pedida abarca ${diasPedidos} dias y el maximo por consulta es ${maximo}`,
    );
  }
}
