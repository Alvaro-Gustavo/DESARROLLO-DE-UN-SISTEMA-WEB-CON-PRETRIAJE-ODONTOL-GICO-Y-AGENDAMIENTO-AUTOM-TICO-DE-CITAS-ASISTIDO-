import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import { AperturaSinTramoError } from '../errors/horarios.errors';
import { BandaHoraria } from '../value-objects/banda-horaria.vo';

export interface ExcepcionHorarioProps {
  readonly id: string;
  readonly doctorId: string;
  /** Fecha de calendario, sin hora. Se compara por dia en la zona del consultorio. */
  readonly fecha: Date;
  readonly disponible: boolean;
  /** Ausente cuando la excepcion abarca el dia completo. */
  readonly tramo?: BandaHoraria;
  readonly motivo?: string;
  readonly registradoPor: string;
  readonly creadoEn: Date;
}

/**
 * Datos para registrar una excepcion.
 *
 * Sin `id` ni `creadoEn`: los decide la base (`gen_random_uuid()` y
 * `DEFAULT now()`). `registradoPor` SI viaja, porque lo decide la aplicacion a
 * partir del token y es el rastro de quien cerro o abrio ese dia.
 */
export interface DatosNuevaExcepcion {
  readonly doctorId: string;
  readonly fecha: Date;
  readonly disponible: boolean;
  readonly tramo?: BandaHoraria;
  readonly motivo?: string;
  readonly registradoPor: string;
}

/**
 * Desviacion de la jornada semanal para una fecha concreta (RN-02).
 *
 * La jornada semanal describe lo HABITUAL; esta entidad describe el dia que se
 * aparta de ello. Cubre los dos sentidos con un solo concepto:
 *
 *   disponible = false  ->  CIERRE (vacaciones, feriado, congreso, baja)
 *   disponible = true   ->  APERTURA extraordinaria (el sabado que si atiende)
 *
 * Sin tramo, la excepcion abarca el dia completo; con tramo, solo esa franja.
 * El cierre parcial es lo que permite bloquear una tarde sin borrar la banda
 * semanal y tener que volver a crearla despues.
 *
 * POR QUE UNA SOLA ENTIDAD Y NO DOS (`Cierre` y `Apertura`). Las dos responden
 * a la misma pregunta del generador de rejilla —"¿que cambia este dia respecto
 * de lo habitual?"— y se consultan juntas, por doctor y rango de fechas.
 * Separarlas obligaria a dos consultas y a fusionar sus resultados en el orden
 * correcto, que es trabajo sin beneficio.
 *
 * ORDEN DE PRECEDENCIA, que el modulo de disponibilidad debe respetar: las
 * excepciones se aplican SOBRE la jornada semanal, y un cierre gana a una
 * apertura del mismo tramo. Una fecha con cierre de dia completo no oferta nada,
 * aunque exista tambien una apertura.
 *
 * Inmutable: no tiene metodos que muten. Corregir una excepcion es borrarla y
 * registrar otra, y eso es correcto porque —a diferencia de un log— no es
 * testimonio de un acto, sino configuracion vigente.
 */
export class ExcepcionHorario {
  private static readonly PATRON_UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

  static readonly MAX_MOTIVO = 200;

  readonly id: string;
  readonly doctorId: string;
  readonly fecha: Date;
  readonly disponible: boolean;
  readonly tramo?: BandaHoraria;
  readonly motivo?: string;
  readonly registradoPor: string;
  readonly creadoEn: Date;

  private constructor(props: ExcepcionHorarioProps) {
    this.id = props.id;
    this.doctorId = props.doctorId;
    this.fecha = props.fecha;
    this.disponible = props.disponible;
    this.tramo = props.tramo;
    this.motivo = props.motivo;
    this.registradoPor = props.registradoPor;
    this.creadoEn = props.creadoEn;
  }

  /**
   * Unica via de construccion validada.
   *
   * @throws AperturaSinTramoError si abre el dia sin indicar la franja.
   * @throws ValorInvalidoError si un identificador no es UUID, la fecha es
   *   invalida o el motivo excede el ancho de la columna.
   */
  static crear(props: ExcepcionHorarioProps): ExcepcionHorario {
    ExcepcionHorario.validar(props);

    return new ExcepcionHorario(props);
  }

  /** Mapea una fila existente. NO valida. Solo la usa el adaptador. */
  static reconstituir(props: ExcepcionHorarioProps): ExcepcionHorario {
    return new ExcepcionHorario(props);
  }

  /**
   * Comprueba las invariantes de unos datos de alta, antes de que exista fila.
   *
   * Existe aparte de `crear` porque el alta no conoce todavia el `id` ni
   * `creadoEn` —los pone la base— y, aun asi, los datos tienen que validarse
   * ANTES de abrir una transaccion.
   */
  static validarAlta(datos: DatosNuevaExcepcion): void {
    ExcepcionHorario.validar({
      ...datos,
      // Valores de relleno que la base sustituira; no participan en ninguna
      // regla de negocio y por eso se pueden fabricar aqui sin mentir.
      id: '00000000-0000-4000-8000-000000000000',
      creadoEn: new Date(0),
    });
  }

  private static validar(props: ExcepcionHorarioProps): void {
    const identificadores: ReadonlyArray<[string, string]> = [
      ['doctor', props.doctorId],
      ['usuario que registra', props.registradoPor],
    ];

    for (const [nombre, valor] of identificadores) {
      if (!ExcepcionHorario.PATRON_UUID.test(valor)) {
        throw new ValorInvalidoError(`El ${nombre} no es un UUID valido`);
      }
    }

    if (Number.isNaN(props.fecha.getTime())) {
      throw new ValorInvalidoError('La fecha de la excepcion no es valida');
    }

    // CHECK chk_excepcion_apertura_con_tramo, comprobado aqui para dar un
    // mensaje accionable en vez de un 23514 del motor.
    if (props.disponible && props.tramo === undefined) {
      throw new AperturaSinTramoError();
    }

    if (
      props.motivo !== undefined &&
      props.motivo.length > ExcepcionHorario.MAX_MOTIVO
    ) {
      throw new ValorInvalidoError(
        `El motivo no puede exceder ${ExcepcionHorario.MAX_MOTIVO} caracteres`,
      );
    }
  }

  /** ¿Afecta al dia completo, en vez de a una franja? */
  esDeDiaCompleto(): boolean {
    return this.tramo === undefined;
  }

  /** ¿Cierra total o parcialmente la agenda de ese dia? */
  esCierre(): boolean {
    return !this.disponible;
  }

  esDelDoctor(doctorId: string): boolean {
    return this.doctorId === doctorId;
  }
}
