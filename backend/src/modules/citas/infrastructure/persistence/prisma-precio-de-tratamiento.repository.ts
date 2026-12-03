import { Injectable } from '@nestjs/common';

import { Dinero } from '../../../../shared/domain/value-objects/dinero.vo';
import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import { PrecioDeTratamientoPort } from '../../domain/ports/precio-de-tratamiento.port';

/**
 * Lee el precio base de un tratamiento, y nada mas.
 *
 * `select` de UNA columna, no la fila. No es microoptimizacion: el catalogo lleva
 * `doctorId`, `duracionMinutos` y `activo`, y traerlos pondria a disposicion del
 * modulo de Citas datos que no le corresponde interpretar. Lo que no se lee no se
 * puede filtrar por error hacia una respuesta — el mismo criterio que
 * `historialDeAsistencia` y que `TramoOcupado` en Disponibilidad.
 *
 * NO FILTRA POR `activo`, y la ausencia es deliberada. Un tratamiento retirado
 * del catalogo no debe poder reservarse de nuevo, pero las citas ya reservadas
 * sobre el tienen que poder confirmarse: si se filtrara, desactivar un
 * tratamiento dejaria sin via de cobro a las reservas en curso y sus franjas
 * acabarian expirando. Donde corresponde impedir la venta es en el alta, no aqui.
 *
 * LA CONVERSION DEL DECIMAL PASA POR CADENA, nunca por `number`. El motor
 * devuelve un `Prisma.Decimal`; `toFixed(2)` lo pasa a texto y
 * `Dinero.desdePersistencia` lo lee a centavos enteros. Hacer `Number(decimal)`
 * en medio metería el valor en un flotante de JavaScript antes de que nadie
 * pudiera opinar, que es justo lo que `Dinero` existe para evitar.
 */
@Injectable()
export class PrismaPrecioDeTratamientoRepository
  implements PrecioDeTratamientoPort
{
  constructor(private readonly prisma: PrismaService) {}

  async precioBaseDe(tipoTratamientoId: string): Promise<Dinero | null> {
    const fila = await this.prisma.tipoTratamiento.findUnique({
      where: { id: tipoTratamientoId },
      select: { precioBase: true },
    });

    if (fila === null) {
      return null;
    }

    return Dinero.desdePersistencia(fila.precioBase.toFixed(2));
  }
}
