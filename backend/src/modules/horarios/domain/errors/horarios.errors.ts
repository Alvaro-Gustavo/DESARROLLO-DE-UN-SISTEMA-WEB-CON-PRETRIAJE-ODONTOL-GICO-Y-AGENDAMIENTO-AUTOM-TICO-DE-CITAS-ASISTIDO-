import {
  ConflictoDeEstadoError,
  OperacionNoPermitidaError,
  RecursoNoEncontradoError,
  ValorInvalidoError,
} from '../../../../shared/domain/errors/domain.error';
import { BandaHoraria } from '../value-objects/banda-horaria.vo';
import { DiaSemana } from '../value-objects/dia-semana.vo';

/**
 * Errores de dominio del modulo de Horarios.
 *
 * Extienden las categorias compartidas, asi que AllExceptionsFilter ya sabe
 * traducirlos sin que haya que tocarlo.
 *
 * Ninguno lleva el identificador de un recurso en el mensaje: un identificador
 * ahi convierte el error en una confirmacion de que ese registro existe.
 *
 * A QUIEN LLEGA CADA MENSAJE, que no es lo mismo para todas las categorias y
 * conviene no confundirlo:
 *
 *   - `OperacionNoPermitidaError` (403) — el texto SI sale al cliente. Es la
 *     politica de AllExceptionsFilter: un 403 explica que accion concreta no se
 *     permite, y eso es lo unico accionable. `JornadaAjenaNoModificableError`
 *     esta en este grupo y se redacta para ser leida.
 *   - `RecursoNoEncontradoError` (404), `ConflictoDeEstadoError` (409) y
 *     `ValorInvalidoError` (400) — el filtro los sustituye por un mensaje
 *     GENERICO. Su texto detallado va al log del servidor, localizable por
 *     `traceId`, y sirve para diagnosticar, no para que el usuario lo lea.
 *
 * Por eso `BandasSolapadasError` nombra el dia y las dos bandas: no es para la
 * respuesta HTTP —que llega generica— sino para que quien investigue el log
 * sepa que cruce rechazo el sistema sin tener que reproducirlo. Si el detalle
 * tuviera que llegar al usuario, la decision correcta no seria cambiar este
 * mensaje, sino la politica del filtro para los 409, y eso afecta a los once
 * modulos.
 */

/**
 * El doctor cuya jornada se intenta leer o definir no existe.
 *
 * NO se reutiliza `DoctorNoEncontradoError` del modulo de Doctores, por la misma
 * razon documentada en `PerfilDoctorPort`: compartir el puerto es compartir la
 * PREGUNTA, no la respuesta a "que hago si no hay perfil". Aqui el mensaje
 * accionable es distinto.
 */
export class DoctorDeJornadaNoEncontradoError extends RecursoNoEncontradoError {
  constructor() {
    super('Doctor no encontrado');
  }
}

export class ExcepcionNoEncontradaError extends RecursoNoEncontradoError {
  constructor() {
    super('Excepcion de horario no encontrada');
  }
}

/**
 * La cuenta tiene rol ODONTOLOGO pero no tiene perfil de doctor dado de alta.
 *
 * Es la distincion ROL / PERFIL que documenta `PerfilDoctorPort`: no es un error
 * del sistema, es un paso administrativo que falta.
 */
export class DoctorSinPerfilError extends ConflictoDeEstadoError {
  constructor() {
    super(
      'Esta cuenta no tiene perfil de doctor dado de alta: no puede definir una jornada laboral',
    );
  }
}

/**
 * Se intenta modificar la jornada de otro profesional.
 *
 * 403 y no 404, siguiendo el criterio de `OperacionNoPermitidaError`: quien
 * recibe este error es personal de la clinica y acaba de poder LEER esa jornada
 * —el listado se la muestra—, asi que ocultarle el recurso no ocultaria nada y
 * ademas seria incoherente.
 */
export class JornadaAjenaNoModificableError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'Solo el propio profesional o un administrador pueden modificar su jornada laboral',
    );
  }
}

/**
 * Dos bandas del mismo dia se cruzan.
 *
 * Corresponde al EXCLUDE `excl_horarios_doctor_sin_solapamiento`, pero se
 * detecta en el dominio por dos motivos: para poder nombrar CUALES se cruzan en
 * el log —el motor solo emite SQLSTATE 23P01— y, sobre todo, para fallar ANTES
 * de abrir la transaccion que borra la jornada anterior.
 */
export class BandasSolapadasError extends ConflictoDeEstadoError {
  /**
   * Publico, aunque las dos factorias de abajo sean la via preferente.
   *
   * No se deja privado por una razon practica: `expect(...).toThrow(Clase)` de
   * Jest exige un constructor publico, y un error que no se puede nombrar en
   * una prueba es un error cuya traduccion a HTTP nadie verifica.
   */
  constructor(mensaje: string) {
    super(mensaje);
  }

  /**
   * Cruce detectado por el dominio, que sabe exactamente cuales son.
   *
   * Es la via normal. Nombra el dia y las dos bandas para el log; la respuesta
   * HTTP llega generica, como todo 409. Ver la nota del archivo.
   */
  static entre(
    dia: DiaSemana,
    primera: BandaHoraria,
    segunda: BandaHoraria,
  ): BandasSolapadasError {
    return new BandasSolapadasError(
      `El ${dia.toLowerCase()} las bandas ${primera.toString()} y ${segunda.toString()} se solapan`,
    );
  }

  /**
   * Cruce que solo detecto el motor.
   *
   * No se alcanza si `JornadaSemanal.crear` hace su trabajo, porque valida antes
   * de escribir. Existe porque la alternativa es que un fallo de esa validacion
   * salga al cliente como un 500: el EXCLUDE es la red de seguridad, no la via
   * normal.
   *
   * No nombra las bandas, y es deliberado: PostgreSQL no dice cuales se
   * cruzaron, e inventar un par para rellenar el mensaje seria mentirle al
   * usuario sobre que corregir.
   */
  static detectadaPorElMotor(): BandasSolapadasError {
    return new BandasSolapadasError(
      'Dos tramos de la jornada se solapan; revise las horas enviadas',
    );
  }
}

/**
 * La excepcion de apertura extraordinaria llego sin tramo horario.
 *
 * Corresponde al CHECK `chk_excepcion_apertura_con_tramo`, y la exigencia es
 * asimetrica a proposito: un CIERRE sin tramo es valido —cierra el dia
 * completo—, pero una APERTURA sin tramo abriria de 00:00 a 24:00, que no es lo
 * que nadie quiere expresar.
 */
export class AperturaSinTramoError extends ValorInvalidoError {
  constructor() {
    super(
      'Una apertura extraordinaria debe indicar el tramo horario: sin el abriria el dia completo',
    );
  }
}
