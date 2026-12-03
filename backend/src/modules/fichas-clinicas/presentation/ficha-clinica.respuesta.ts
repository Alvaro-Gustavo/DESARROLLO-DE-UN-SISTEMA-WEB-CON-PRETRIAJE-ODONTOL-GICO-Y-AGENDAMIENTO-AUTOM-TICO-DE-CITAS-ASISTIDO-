import { PaginaDe } from '../../../shared/domain/pagina';
import { FichaClinica } from '../domain/entities/ficha-clinica.entity';
import {
  OdontogramaPieza,
  PiezaVigente,
  odontogramaDeLaConsulta,
} from '../domain/entities/odontograma-pieza.entity';
import type { FichaConPiezas } from '../domain/ports/ficha-clinica.repository.port';
import {
  EstadoPieza,
  estaAusente,
  requiereTratamiento,
} from '../domain/value-objects/estado-pieza.vo';

/**
 * Formas con las que el historial clinico sale por HTTP.
 *
 * Existen para que las entidades de dominio NO se serialicen directamente. Si se
 * devolviera la entidad tal cual, el value object NumeroPieza saldria como un
 * objeto anidado `{ valor }` y cada campo que se anadiera manana apareceria en
 * la respuesta sin que nadie lo decidiera.
 *
 * En este modulo esa regla general tiene un filo extra: los campos que aqui se
 * omiten son datos de salud. Una serializacion automatica que un dia incluyera
 * de mas no seria un detalle estetico, seria una fuga.
 */

export interface FichaClinicaRespuesta {
  readonly id: string;
  readonly pacienteId: string;
  readonly doctorId: string;
  readonly citaId: string | null;
  /** Descifrado. Solo llega aqui si el caso de uso autorizo la lectura. */
  readonly diagnostico: string | null;
  readonly notas: string | null;
  readonly creadoEn: string;
}

export interface OdontogramaPiezaRespuesta {
  readonly id: string;
  readonly fichaClinicaId: string;
  readonly numeroPieza: number;
  readonly estado: EstadoPieza;
  readonly observacion: string | null;
  readonly registradoEn: string;
}

/**
 * Una pieza del odontograma consolidado.
 *
 * Incluye `cuadrante` y dos banderas clinicas derivadas —`ausente` y
 * `requiereTratamiento`— para que la interfaz no tenga que replicar la notacion
 * FDI ni la clasificacion de estados. Es la misma razon por la que la respuesta
 * de Cita incluye `transicionesPermitidas`: dos copias de la misma regla en
 * cliente y servidor acaban divergiendo.
 */
export interface PiezaVigenteRespuesta {
  readonly numeroPieza: number;
  readonly cuadrante: number;
  readonly estado: EstadoPieza;
  /** Null si el solicitante no firmo la anotacion. Ver ConsultarOdontogramaUseCase. */
  readonly observacion: string | null;
  readonly registradoEn: string;
  readonly fichaClinicaId: string;
  readonly ausente: boolean;
  readonly requiereTratamiento: boolean;
}

/**
 * Odontograma completo del paciente.
 *
 * El resumen va calculado en el servidor para que no haya dos formas distintas
 * de contarlo. `piezasRegistradas` NO es 32: es cuantas piezas tienen alguna
 * anotacion. Un odontograma recien empezado tiene la mayoria sin registrar, y
 * eso es informacion clinica —no se sabe nada de esa pieza—, distinta de
 * haberla observado sana.
 */
export interface OdontogramaRespuesta {
  readonly pacienteId: string;
  readonly piezasRegistradas: number;
  readonly piezasAusentes: number;
  readonly piezasQueRequierenTratamiento: number;
  readonly piezas: readonly PiezaVigenteRespuesta[];
}

/**
 * El odontograma de UNA consulta: lo que se anoto y firmo en esa ficha.
 *
 * Misma forma que `OdontogramaRespuesta` sin `pacienteId` —ya lo lleva la ficha—
 * para que la interfaz pinte con el mismo componente el consolidado y cada
 * consulta. `piezasRegistradas` cuenta las piezas tocadas ESE DIA, no las de la
 * boca: una revision que solo miro dos piezas dice 2, y eso es lo cierto.
 *
 * `anotaciones` cuenta las filas, repeticiones incluidas. Si es mayor que
 * `piezasRegistradas`, alguna pieza se anoto dos veces en la consulta y aqui se
 * muestra la ultima.
 */
export interface OdontogramaDeConsultaRespuesta {
  readonly piezasRegistradas: number;
  readonly piezasAusentes: number;
  readonly piezasQueRequierenTratamiento: number;
  readonly anotaciones: number;
  readonly piezas: readonly PiezaVigenteRespuesta[];
}

/** Una ficha del historial con la radiografia de su consulta. */
export interface FichaDelHistorialRespuesta extends FichaClinicaRespuesta {
  readonly odontograma: OdontogramaDeConsultaRespuesta;
}

export interface PaginaRespuesta<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly pagina: number;
  readonly tamanoPagina: number;
  /** Calculado aqui para que el cliente no tenga que replicar la division. */
  readonly totalPaginas: number;
}

export const aFichaClinicaRespuesta = (
  ficha: FichaClinica,
): FichaClinicaRespuesta => ({
  id: ficha.id,
  pacienteId: ficha.pacienteId,
  doctorId: ficha.doctorId,
  citaId: ficha.citaId,
  diagnostico: ficha.diagnostico,
  notas: ficha.notas,
  creadoEn: ficha.creadoEn.toISOString(),
});

export const aPiezaRespuesta = (
  pieza: OdontogramaPieza,
): OdontogramaPiezaRespuesta => ({
  id: pieza.id,
  fichaClinicaId: pieza.fichaClinicaId,
  numeroPieza: pieza.numeroPieza.valor,
  estado: pieza.estado,
  observacion: pieza.observacion,
  registradoEn: pieza.registradoEn.toISOString(),
});

const aPiezaVigenteRespuesta = (
  pieza: PiezaVigente,
): PiezaVigenteRespuesta => ({
  numeroPieza: pieza.numeroPieza.valor,
  cuadrante: pieza.numeroPieza.cuadrante(),
  estado: pieza.estado,
  observacion: pieza.observacion,
  registradoEn: pieza.registradoEn.toISOString(),
  fichaClinicaId: pieza.fichaClinicaId,
  ausente: estaAusente(pieza.estado),
  requiereTratamiento: requiereTratamiento(pieza.estado),
});

export const aOdontogramaRespuesta = (
  pacienteId: string,
  piezas: readonly PiezaVigente[],
): OdontogramaRespuesta => ({
  pacienteId,
  piezasRegistradas: piezas.length,
  piezasAusentes: piezas.filter((pieza) => estaAusente(pieza.estado)).length,
  piezasQueRequierenTratamiento: piezas.filter((pieza) =>
    requiereTratamiento(pieza.estado),
  ).length,
  piezas: piezas.map(aPiezaVigenteRespuesta),
});

export const aFichaDelHistorialRespuesta = ({
  ficha,
  piezas,
}: FichaConPiezas): FichaDelHistorialRespuesta => {
  const alCierre = odontogramaDeLaConsulta(ficha, piezas);

  return {
    ...aFichaClinicaRespuesta(ficha),
    odontograma: {
      piezasRegistradas: alCierre.length,
      piezasAusentes: alCierre.filter((p) => estaAusente(p.estado)).length,
      piezasQueRequierenTratamiento: alCierre.filter((p) =>
        requiereTratamiento(p.estado),
      ).length,
      anotaciones: piezas.length,
      piezas: alCierre.map(aPiezaVigenteRespuesta),
    },
  };
};

export const aPaginaRespuesta = (
  pagina: PaginaDe<FichaConPiezas>,
): PaginaRespuesta<FichaDelHistorialRespuesta> => ({
  items: pagina.items.map(aFichaDelHistorialRespuesta),
  total: pagina.total,
  pagina: pagina.pagina,
  tamanoPagina: pagina.tamanoPagina,
  totalPaginas: Math.ceil(pagina.total / pagina.tamanoPagina),
});
