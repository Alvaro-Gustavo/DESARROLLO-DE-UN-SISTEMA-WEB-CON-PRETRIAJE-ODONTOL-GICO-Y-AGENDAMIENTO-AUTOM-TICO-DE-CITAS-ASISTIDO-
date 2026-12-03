import { PaginaDe } from '../../../shared/domain/pagina';
import { Recepcionista } from '../domain/entities/recepcionista.entity';

/**
 * Forma con la que un recepcionista sale por HTTP.
 *
 * Existe aunque la entidad tenga solo tres campos, y precisamente por eso: si
 * se devolviera la entidad tal cual, cualquier campo que se le anada manana
 * aparecería en la respuesta sin que nadie lo decidiera. La superficie publica
 * se declara, no se hereda.
 *
 * El nombre de la persona NO esta: vive en su Usuario y no se duplica en el
 * perfil. Cuando la interfaz lo necesite, se resolvera con una proyeccion que
 * cruce ambos, no anadiendo el campo aqui.
 */
export interface RecepcionistaRespuesta {
  readonly id: string;
  readonly usuarioId: string;
  readonly creadoEn: string;
}

export interface PaginaRespuesta<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly pagina: number;
  readonly tamanoPagina: number;
  /** Calculado aqui para que el cliente no tenga que replicar la division. */
  readonly totalPaginas: number;
}

export const aRecepcionistaRespuesta = (
  recepcionista: Recepcionista,
): RecepcionistaRespuesta => ({
  id: recepcionista.id,
  usuarioId: recepcionista.usuarioId,
  creadoEn: recepcionista.creadoEn.toISOString(),
});

export const aPaginaRespuesta = (
  pagina: PaginaDe<Recepcionista>,
): PaginaRespuesta<RecepcionistaRespuesta> => ({
  items: pagina.items.map(aRecepcionistaRespuesta),
  total: pagina.total,
  pagina: pagina.pagina,
  tamanoPagina: pagina.tamanoPagina,
  totalPaginas: Math.ceil(pagina.total / pagina.tamanoPagina),
});
