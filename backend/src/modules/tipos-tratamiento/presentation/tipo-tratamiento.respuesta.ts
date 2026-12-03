import { PaginaDe } from '../../../shared/domain/pagina';
import { TipoTratamiento } from '../domain/entities/tipo-tratamiento.entity';

/**
 * Forma con la que un tipo de tratamiento sale por HTTP.
 *
 * Existe para que la entidad de dominio NO se serialice directamente. Si se
 * devolviera tal cual, `Dinero` saldria como `{ centavos: 15000n }` —un BigInt,
 * que ademas `JSON.stringify` no sabe serializar y hace fallar la respuesta con
 * un TypeError— y los value objects `NombreTratamiento` y `DuracionTratamiento`
 * apareceran como objetos envueltos en vez de como los escalares que el cliente
 * espera. Ademas, cada campo nuevo se publicaria sin que nadie lo decidiera.
 */
export interface TipoTratamientoRespuesta {
  readonly id: string;
  readonly doctorId: string;
  readonly nombre: string;
  /**
   * Precio base como CADENA decimal, nunca como numero.
   *
   * Un `number` en JSON es un flotante IEEE 754, y el cliente que lo lea recibe
   * el mismo problema de redondeo que el servidor se ha tomado la molestia de
   * evitar internamente. Serializarlo como texto entrega el importe exacto. Es
   * ademas el formato que el cliente debe devolver al emitir un presupuesto, asi
   * que puede reenviarlo tal cual sin convertirlo.
   */
  readonly precioBase: string;
  readonly duracionMinutos: number;
  /**
   * Si esta en la oferta actual.
   *
   * Un tratamiento con `activo: false` sigue siendo visible y sigue apareciendo
   * en las citas y presupuestos historicos que lo referencian; lo que no debe
   * hacer el cliente es ofrecerlo al agendar o al presupuestar algo nuevo.
   */
  readonly activo: boolean;
  /**
   * Ruta de la portada (`/uploads/tratamientos/<uuid>.<ext>`) o null.
   *
   * RELATIVA al backend, no una URL absoluta: el navegador la pide por el mismo
   * proxy que el resto de la API, igual que las imagenes del portal.
   */
  readonly imagenUrl: string | null;
  /** Texto del modal «Ver detalles» de la reserva, o null si no se redacto. */
  readonly descripcion: string | null;
}

export interface PaginaRespuesta<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly pagina: number;
  readonly tamanoPagina: number;
  /** Calculado aqui para que el cliente no tenga que replicar la division. */
  readonly totalPaginas: number;
}

export const aTipoTratamientoRespuesta = (
  tipo: TipoTratamiento,
): TipoTratamientoRespuesta => ({
  id: tipo.id,
  doctorId: tipo.doctorId,
  nombre: tipo.nombre.valor,
  precioBase: tipo.precioBase.aCadenaDecimal(),
  duracionMinutos: tipo.duracion.minutos,
  activo: tipo.activo,
  imagenUrl: tipo.imagenUrl,
  descripcion: tipo.descripcion,
});

export const aPaginaRespuesta = (
  pagina: PaginaDe<TipoTratamiento>,
): PaginaRespuesta<TipoTratamientoRespuesta> => ({
  items: pagina.items.map(aTipoTratamientoRespuesta),
  total: pagina.total,
  pagina: pagina.pagina,
  tamanoPagina: pagina.tamanoPagina,
  totalPaginas: Math.ceil(pagina.total / pagina.tamanoPagina),
});
