import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import { EstadoPieza } from '../value-objects/estado-pieza.vo';
import { NumeroPieza } from '../value-objects/numero-pieza.vo';

export interface OdontogramaPiezaProps {
  readonly id: string;
  readonly fichaClinicaId: string;
  readonly numeroPieza: NumeroPieza;
  readonly estado: EstadoPieza;
  readonly observacion: string | null;
  readonly registradoEn: Date;
}

export interface DatosNuevaPieza {
  readonly fichaClinicaId: string;
  readonly numeroPieza: NumeroPieza;
  readonly estado: EstadoPieza;
  readonly observacion: string | null;
}

/**
 * Una anotacion del odontograma: el estado de UNA pieza en UN momento.
 *
 * No es "la pieza 11 del paciente". Es "lo que se observo de la pieza 11 el 16
 * de septiembre en la ficha X". Esa diferencia es el modelo entero: la tabla no
 * guarda 32 filas por paciente que se van pisando, guarda todas las
 * observaciones que se han hecho nunca, y el odontograma vigente se CALCULA
 * tomando la ultima de cada pieza.
 *
 * Por eso no existe `cambiarEstado`. Cambiar el estado de una pieza es anadir
 * una anotacion nueva, no modificar esta. Y por eso `odontograma_piezas` no
 * lleva UNIQUE (ficha_clinica_id, numero_pieza): varias filas de la misma pieza
 * en la misma ficha son legitimas —una al abrir la consulta y otra al cerrarla,
 * por ejemplo—, no un duplicado a impedir.
 */
export class OdontogramaPieza {
  private static readonly PATRON_UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

  readonly id: string;
  readonly fichaClinicaId: string;
  readonly numeroPieza: NumeroPieza;
  readonly estado: EstadoPieza;
  readonly observacion: string | null;
  readonly registradoEn: Date;

  private constructor(props: OdontogramaPiezaProps) {
    this.id = props.id;
    this.fichaClinicaId = props.fichaClinicaId;
    this.numeroPieza = props.numeroPieza;
    this.estado = props.estado;
    this.observacion = props.observacion;
    this.registradoEn = props.registradoEn;
  }

  static crear(props: OdontogramaPiezaProps): OdontogramaPieza {
    if (!OdontogramaPieza.PATRON_UUID.test(props.id)) {
      throw new ValorInvalidoError(
        'El identificador de la anotacion no es un UUID valido',
      );
    }
    if (!OdontogramaPieza.PATRON_UUID.test(props.fichaClinicaId)) {
      throw new ValorInvalidoError('La ficha clinica no es un UUID valido');
    }
    if (Number.isNaN(props.registradoEn.getTime())) {
      throw new ValorInvalidoError('La fecha de registro no es valida');
    }

    return new OdontogramaPieza(props);
  }

  /** Mapea una fila existente. NO valida. Solo la usa el adaptador. */
  static reconstituir(props: OdontogramaPiezaProps): OdontogramaPieza {
    return new OdontogramaPieza(props);
  }
}

/**
 * Estado VIGENTE de una pieza: la ultima anotacion registrada para ese numero,
 * mirando todas las fichas del paciente.
 *
 * Es un modelo de LECTURA, no una entidad: no tiene identidad propia ni ciclo de
 * vida, se calcula. Por eso arrastra `doctorId` de la ficha de origen, que no es
 * una columna de `odontograma_piezas`: el caso de uso lo necesita para decidir
 * si el solicitante puede ver la `observacion` en texto libre.
 */
export interface PiezaVigente {
  readonly numeroPieza: NumeroPieza;
  readonly estado: EstadoPieza;
  readonly observacion: string | null;
  readonly registradoEn: Date;
  readonly fichaClinicaId: string;
  /** Doctor que firmo la ficha de la que procede esta anotacion. */
  readonly doctorId: string;
}

/**
 * El odontograma de UNA consulta: como quedo cada pieza que se anoto en esa
 * ficha, al cerrarla.
 *
 * ES LA RADIOGRAFIA DEL INSTANTE, no el acumulado. El odontograma vigente
 * (`odontogramaVigente` del repositorio) cruza todas las fichas del paciente y
 * responde «como esta la boca hoy»; esta funcion mira SOLO las anotaciones de
 * una ficha y responde «que se observo y firmo en esa consulta». Una pieza que
 * no se toco ese dia no aparece, aunque otra ficha la tenga anotada: atribuirla
 * a esta consulta seria afirmar que este profesional la reviso ese dia.
 *
 * DENTRO DE LA FICHA SE APLICA LA MISMA REGLA QUE FUERA: si una pieza se anoto
 * dos veces —al abrir y al cerrar la consulta—, vale la ultima por
 * `registradoEn`, con el id como desempate estable. Es el mismo orden que el
 * `DISTINCT ON` del odontograma vigente, para que las dos lecturas no puedan
 * discrepar sobre cual de dos anotaciones gana.
 *
 * Pura y sin E/S: el adaptador ya trajo las piezas de la ficha en la misma
 * consulta que la ficha, y aqui solo se reducen.
 */
export function odontogramaDeLaConsulta(
  ficha: { readonly id: string; readonly doctorId: string },
  piezas: readonly OdontogramaPieza[],
): readonly PiezaVigente[] {
  const ultimaPorNumero = new Map<number, OdontogramaPieza>();

  for (const pieza of piezas) {
    if (pieza.fichaClinicaId !== ficha.id) {
      // Defensa: una anotacion de otra ficha nunca entra en esta radiografia.
      continue;
    }

    const numero = pieza.numeroPieza.valor;
    const previa = ultimaPorNumero.get(numero);

    if (previa === undefined || esPosterior(pieza, previa)) {
      ultimaPorNumero.set(numero, pieza);
    }
  }

  return [...ultimaPorNumero.values()]
    .sort((a, b) => a.numeroPieza.valor - b.numeroPieza.valor)
    .map((pieza) => ({
      numeroPieza: pieza.numeroPieza,
      estado: pieza.estado,
      observacion: pieza.observacion,
      registradoEn: pieza.registradoEn,
      fichaClinicaId: pieza.fichaClinicaId,
      doctorId: ficha.doctorId,
    }));
}

const esPosterior = (a: OdontogramaPieza, b: OdontogramaPieza): boolean => {
  const diferencia = a.registradoEn.getTime() - b.registradoEn.getTime();
  return diferencia !== 0 ? diferencia > 0 : a.id > b.id;
};
