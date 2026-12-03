import { PaginaDe } from '../../../shared/domain/pagina';
import { PresupuestoItem } from '../domain/entities/presupuesto-item.entity';
import { Presupuesto } from '../domain/entities/presupuesto.entity';
import {
  EstadoPresupuesto,
  transicionesPermitidas,
} from '../domain/value-objects/estado-presupuesto.vo';

/**
 * Forma con la que un presupuesto sale por HTTP.
 *
 * Existe para que la entidad de dominio NO se serialice directamente. Si se
 * devolviera tal cual, el value object `Dinero` saldria como `{ centavos: ... }`
 * —un BigInt, que ademas `JSON.stringify` no sabe serializar y hace fallar la
 * respuesta con un TypeError— y cada campo nuevo apareceria sin que nadie lo
 * decidiera.
 */

export interface PresupuestoItemRespuesta {
  readonly id: string;
  readonly tipoTratamientoId: string;
  readonly cantidad: number;
  /** Cadena decimal con dos decimales, nunca un numero. Ver la nota de abajo. */
  readonly precioUnitario: string;
  readonly subtotal: string;
}

export interface PresupuestoRespuesta {
  readonly id: string;
  readonly pacienteId: string;
  readonly doctorId: string;
  /**
   * Estado VIGENTE, que puede no ser el almacenado.
   *
   * Si la vigencia expiro, aqui aparece VENCIDO aunque la columna siga diciendo
   * ENVIADO. Es la unica via por la que ese valor llega al cliente.
   */
  readonly estado: EstadoPresupuesto;
  /**
   * Estado tal y como esta en la base.
   *
   * Se expone ademas del vigente porque son cosas distintas y ocultarlo
   * obligaria al cliente a adivinar por que una transicion que parece legal
   * —aceptar un ENVIADO— es rechazada. Con los dos campos, un presupuesto
   * caducado se explica solo.
   */
  readonly estadoAlmacenado: EstadoPresupuesto;
  readonly vencido: boolean;
  readonly fechaVencimiento: string | null;
  /**
   * Transiciones alcanzables desde el estado ALMACENADO.
   *
   * Se incluye para que la interfaz pinte solo los botones legales en vez de
   * replicar la maquina de estados en el cliente, que es como las dos copias
   * acaban divergiendo. No es informacion sensible: la maquina de estados es
   * parte del contrato de la API.
   */
  readonly transicionesPermitidas: readonly EstadoPresupuesto[];
  /**
   * Suma exacta de los subtotales, como CADENA decimal.
   *
   * No se devuelve como numero JSON a proposito. Un `number` en JSON es un
   * flotante IEEE 754, y el cliente que lo lea recibe el mismo problema de
   * redondeo que el servidor se ha tomado la molestia de evitar internamente.
   * Serializarlo como texto entrega el importe exacto.
   */
  readonly total: string;
  readonly items: readonly PresupuestoItemRespuesta[];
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

const aItemRespuesta = (item: PresupuestoItem): PresupuestoItemRespuesta => ({
  id: item.id,
  tipoTratamientoId: item.tipoTratamientoId,
  cantidad: item.cantidad,
  precioUnitario: item.precioUnitario.aCadenaDecimal(),
  subtotal: item.subtotal().aCadenaDecimal(),
});

/**
 * Mapea a la respuesta publica.
 *
 * Recibe `ahora` porque el estado vigente depende del reloj. Pasarlo como
 * argumento —en vez de que el mapeador llame a `new Date()`— mantiene la
 * coherencia de una pagina entera: todas sus filas se evaluan contra el mismo
 * instante, y no contra el momento en que al bucle le toco cada una.
 */
export const aPresupuestoRespuesta = (
  presupuesto: Presupuesto,
  ahora: Date,
): PresupuestoRespuesta => ({
  id: presupuesto.id,
  pacienteId: presupuesto.pacienteId,
  doctorId: presupuesto.doctorId,
  estado: presupuesto.estadoVigente(ahora),
  estadoAlmacenado: presupuesto.estado,
  vencido: presupuesto.estaVencido(ahora),
  fechaVencimiento: presupuesto.fechaVencimiento?.toISOString() ?? null,
  transicionesPermitidas: transicionesPermitidas(presupuesto.estado),
  total: presupuesto.total().aCadenaDecimal(),
  items: presupuesto.items.map(aItemRespuesta),
  creadoEn: presupuesto.creadoEn.toISOString(),
});

export const aPaginaRespuesta = (
  pagina: PaginaDe<Presupuesto>,
  ahora: Date,
): PaginaRespuesta<PresupuestoRespuesta> => ({
  items: pagina.items.map((p) => aPresupuestoRespuesta(p, ahora)),
  total: pagina.total,
  pagina: pagina.pagina,
  tamanoPagina: pagina.tamanoPagina,
  totalPaginas: Math.ceil(pagina.total / pagina.tamanoPagina),
});
