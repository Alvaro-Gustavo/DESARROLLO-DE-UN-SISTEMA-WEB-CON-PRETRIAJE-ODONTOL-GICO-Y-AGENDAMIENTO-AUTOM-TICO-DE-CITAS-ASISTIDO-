import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import {
  PresupuestoSinItemsError,
  PresupuestoVencidoError,
  TransicionDePresupuestoInvalidaError,
} from '../errors/presupuestos.errors';
import { Dinero, sumar } from '../../../../shared/domain/value-objects/dinero.vo';
import {
  EstadoPresupuesto,
  admiteVencimiento,
  esTransicionValida,
} from '../value-objects/estado-presupuesto.vo';
import { DatosNuevoItem, PresupuestoItem } from './presupuesto-item.entity';

export interface PresupuestoProps {
  readonly id: string;
  readonly pacienteId: string;
  /** Odontologo que lo emitio. Sale del token, nunca del cuerpo. */
  readonly doctorId: string;
  /** Estado ALMACENADO. Nunca vale VENCIDO: ese se deriva. */
  readonly estado: EstadoPresupuesto;
  /** Null mientras es BORRADOR. Se fija al ENVIAR. */
  readonly fechaVencimiento: Date | null;
  readonly creadoEn: Date;
  readonly items: readonly PresupuestoItem[];
}

export interface DatosNuevoPresupuesto {
  readonly pacienteId: string;
  readonly doctorId: string;
  readonly items: readonly DatosNuevoItem[];
}

/**
 * Entidad de dominio Presupuesto, agregado raiz de sus lineas.
 *
 * TypeScript puro: sin decoradores de Nest, sin tipos de Prisma, sin HTTP.
 *
 * EL TOTAL NO ES UN CAMPO, ES UNA FUNCION. `presupuestos` no tiene columna de
 * total y no debe tenerla: seria un dato derivado almacenado, es decir, una
 * segunda fuente de verdad que puede discrepar de las lineas que la producen.
 * Un presupuesto cuyo total no cuadra con sus items es peor que uno lento de
 * calcular. La suma es exacta porque `Dinero` trabaja en centavos enteros.
 *
 * EL VENCIMIENTO TAMPOCO SE ALMACENA COMO ESTADO. La columna `estado` guarda
 * ENVIADO; `estadoVigente(ahora)` devuelve VENCIDO cuando la fecha ya paso.
 * Escribirlo exigiria un proceso que recorriera la tabla marcando caducados, y
 * el dia que fallara la fila mentiria. Un derivado que se calcula al leer no
 * puede quedarse obsoleto.
 *
 * Inmutable, como sus hermanas: cambiar de estado devuelve una instancia nueva.
 */
export class Presupuesto {
  private static readonly PATRON_UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

  /**
   * Vigencia por defecto de un presupuesto enviado.
   *
   * 30 dias es una convencion comercial, no una regla clinica. Vive aqui como
   * constante nombrada —y no repartida por los casos de uso— para que el dia que
   * la clinica quiera cambiarla haya un solo sitio que tocar.
   */
  static readonly DIAS_DE_VIGENCIA = 30;

  readonly id: string;
  readonly pacienteId: string;
  readonly doctorId: string;
  readonly estado: EstadoPresupuesto;
  readonly fechaVencimiento: Date | null;
  readonly creadoEn: Date;
  readonly items: readonly PresupuestoItem[];

  private constructor(props: PresupuestoProps) {
    this.id = props.id;
    this.pacienteId = props.pacienteId;
    this.doctorId = props.doctorId;
    this.estado = props.estado;
    this.fechaVencimiento = props.fechaVencimiento;
    this.creadoEn = props.creadoEn;
    this.items = props.items;
  }

  static crear(props: PresupuestoProps): Presupuesto {
    const identificadores: ReadonlyArray<[string, string]> = [
      ['identificador del presupuesto', props.id],
      ['paciente', props.pacienteId],
      ['doctor', props.doctorId],
    ];

    for (const [nombre, valor] of identificadores) {
      if (!Presupuesto.PATRON_UUID.test(valor)) {
        throw new ValorInvalidoError(`El ${nombre} no es un UUID valido`);
      }
    }

    Presupuesto.exigirItems(props.items);

    return new Presupuesto(props);
  }

  /** Mapea una fila existente. NO valida. Solo la usa el adaptador. */
  static reconstituir(props: PresupuestoProps): Presupuesto {
    return new Presupuesto(props);
  }

  /**
   * Exige que el presupuesto tenga lineas, sin necesitar la entidad construida.
   *
   * Misma razon que FichaClinica.exigirContenido: `id` y `creadoEn` los genera el
   * motor, asi que cuando existiria un Presupuesto que validar la fila ya estaria
   * escrita. La regla se comprueba sobre los datos sueltos, antes del INSERT.
   *
   * Un presupuesto sin lineas no es una oferta vacia: es una fila que despues
   * alguien puede ENVIAR a un paciente con un total de cero.
   */
  static exigirItems(items: readonly unknown[]): void {
    if (items.length === 0) {
      throw new PresupuestoSinItemsError();
    }
  }

  /**
   * Suma exacta de los subtotales de las lineas.
   *
   * En centavos enteros de principio a fin: ningun flotante toca este calculo.
   */
  total(): Dinero {
    return sumar(this.items.map((item) => item.subtotal()));
  }

  /**
   * ¿La vigencia expiro?
   *
   * Solo tiene sentido sobre un ENVIADO: un borrador no se ha ofrecido a nadie y
   * uno ya aceptado o rechazado quedo cerrado — que su fecha pase no lo reabre
   * ni lo invalida hacia atras.
   *
   * Recibe `ahora` como argumento en vez de llamar a `new Date()`: el dominio
   * toma el tiempo como dependencia explicita, que es lo que permite probar el
   * vencimiento sin esperar treinta dias.
   */
  estaVencido(ahora: Date): boolean {
    if (!admiteVencimiento(this.estado) || this.fechaVencimiento === null) {
      return false;
    }

    return this.fechaVencimiento.getTime() <= ahora.getTime();
  }

  /**
   * El estado que ve el mundo exterior, que puede no ser el de la columna.
   *
   * Es la unica via por la que VENCIDO llega a la API. La fila sigue diciendo
   * ENVIADO.
   */
  estadoVigente(ahora: Date): EstadoPresupuesto {
    return this.estaVencido(ahora)
      ? EstadoPresupuesto.VENCIDO
      : this.estado;
  }

  /**
   * Avanza por la maquina de estados devolviendo una instancia nueva.
   *
   * Dos reglas distintas, en este orden:
   *
   *   1. La transicion debe ser legal en la maquina de estados. Es una regla
   *      atemporal: BORRADOR nunca salta a ACEPTADO.
   *   2. Un presupuesto vencido no puede aceptarse. Es una regla que depende del
   *      reloj: ayer era legal y hoy no.
   *
   * Se comprueban por separado y lanzan errores distintos porque el cliente
   * necesita distinguirlas: en un caso corrige la peticion, en el otro pide un
   * presupuesto nuevo.
   *
   * SI SE PERMITE RECHAZAR UN PRESUPUESTO VENCIDO, y no es un descuido. Dejar
   * constancia de que el paciente declino es informacion comercial util, y
   * bloquearlo obligaria a que caducados y rechazados fueran indistinguibles en
   * el historico. Lo que no se admite es cobrar por algo cuya vigencia expiro.
   */
  cambiarEstado(nuevo: EstadoPresupuesto, ahora: Date): Presupuesto {
    if (nuevo === this.estado) {
      // Reenviar el estado actual no es un error ni un cambio: la operacion es
      // idempotente, igual que en Cita.
      return this;
    }

    if (!esTransicionValida(this.estado, nuevo)) {
      throw new TransicionDePresupuestoInvalidaError(this.estado, nuevo);
    }

    if (nuevo === EstadoPresupuesto.ACEPTADO && this.estaVencido(ahora)) {
      throw new PresupuestoVencidoError();
    }

    return new Presupuesto({
      ...this.props(),
      estado: nuevo,
      // Al enviar arranca el reloj de la vigencia. Es el momento en que el
      // precio deja de ser un borrador interno y pasa a ser un compromiso.
      fechaVencimiento:
        nuevo === EstadoPresupuesto.ENVIADO
          ? Presupuesto.calcularVencimiento(ahora)
          : this.fechaVencimiento,
    });
  }

  /** `ahora` mas los dias de vigencia, sin tocar la instancia recibida. */
  static calcularVencimiento(ahora: Date): Date {
    const vencimiento = new Date(ahora.getTime());
    vencimiento.setUTCDate(
      vencimiento.getUTCDate() + Presupuesto.DIAS_DE_VIGENCIA,
    );

    return vencimiento;
  }

  esDelDoctor(doctorId: string): boolean {
    return this.doctorId === doctorId;
  }

  esDelPaciente(pacienteId: string): boolean {
    return this.pacienteId === pacienteId;
  }

  private props(): PresupuestoProps {
    return {
      id: this.id,
      pacienteId: this.pacienteId,
      doctorId: this.doctorId,
      estado: this.estado,
      fechaVencimiento: this.fechaVencimiento,
      creadoEn: this.creadoEn,
      items: this.items,
    };
  }
}
