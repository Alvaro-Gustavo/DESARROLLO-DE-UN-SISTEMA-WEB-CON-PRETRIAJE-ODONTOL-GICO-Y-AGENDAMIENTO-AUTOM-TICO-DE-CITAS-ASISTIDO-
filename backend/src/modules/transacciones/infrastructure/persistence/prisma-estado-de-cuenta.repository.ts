import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  DatosDeEstadoDeCuenta,
  EstadoDeCuentaPort,
} from '../../domain/ports/estado-de-cuenta.port';
import { TipoMovimientoFinanciero } from '../../domain/value-objects/tipo-movimiento.vo';

/** '-150.50' -> -15050n. El texto sale de `Decimal.toFixed(2)`: siempre dos decimales. */
const aCentavos = (decimal: string): bigint => {
  const negativo = decimal.startsWith('-');
  const [entera, fraccion] = (negativo ? decimal.slice(1) : decimal).split('.');
  const magnitud = BigInt(entera) * 100n + BigInt(fraccion ?? '0');
  return negativo ? -magnitud : magnitud;
};

/**
 * El estado de cuenta, leido del ledger y de nada mas.
 *
 * TODOS LOS `select` SON EXPLICITOS. No hay un `include` que arrastre relaciones
 * enteras: de `pacientes` salen dos columnas, de `citas` una, de
 * `tipos_tratamiento` el nombre. Las tablas clinicas no aparecen en ninguna
 * consulta de este archivo.
 *
 * LAS SUMAS LAS HACE LA BASE (`groupBy`), sobre todo el ledger del paciente.
 * Hasta ahora el saldo lo sumaba el navegador con la pagina de movimientos que
 * tuviera cargada, y con mas movimientos que una pagina la cifra no era el saldo.
 */
@Injectable()
export class PrismaEstadoDeCuentaRepository implements EstadoDeCuentaPort {
  constructor(private readonly prisma: PrismaService) {}

  async leer(
    pacienteId: string,
    limiteMovimientos: number,
  ): Promise<DatosDeEstadoDeCuenta | null> {
    const paciente = await this.prisma.paciente.findUnique({
      where: { id: pacienteId },
      select: { id: true, nombreCompleto: true },
    });

    if (paciente === null) {
      return null;
    }

    const [sumas, filas, total] = await this.prisma.$transaction([
      this.prisma.transaccionFinanciera.groupBy({
        by: ['tipoMovimiento'],
        where: { pacienteId },
        orderBy: { tipoMovimiento: 'asc' },
        _sum: { monto: true },
      }),
      this.prisma.transaccionFinanciera.findMany({
        where: { pacienteId },
        orderBy: [{ registradoEn: 'desc' }, { id: 'desc' }],
        take: limiteMovimientos,
        select: {
          id: true,
          tipoMovimiento: true,
          monto: true,
          registradoEn: true,
          cita: {
            select: {
              id: true,
              fechaHoraInicio: true,
              tipoTratamiento: { select: { nombre: true } },
            },
          },
        },
      }),
      this.prisma.transaccionFinanciera.count({ where: { pacienteId } }),
    ]);

    const sumasPorTipo: Record<TipoMovimientoFinanciero, bigint> = {
      [TipoMovimientoFinanciero.CARGO]: 0n,
      [TipoMovimientoFinanciero.PAGO]: 0n,
      [TipoMovimientoFinanciero.AJUSTE]: 0n,
      [TipoMovimientoFinanciero.REEMBOLSO]: 0n,
    };
    for (const fila of sumas) {
      sumasPorTipo[fila.tipoMovimiento as TipoMovimientoFinanciero] = aCentavos(
        fila._sum?.monto?.toFixed(2) ?? '0.00',
      );
    }

    return {
      paciente,
      sumasPorTipo,
      totalMovimientos: total,
      movimientos: filas.map((fila) => ({
        id: fila.id,
        tipoMovimiento: fila.tipoMovimiento as TipoMovimientoFinanciero,
        montoCentavos: aCentavos(fila.monto.toFixed(2)),
        registradoEn: fila.registradoEn,
        cita:
          fila.cita === null
            ? null
            : {
                id: fila.cita.id,
                fechaHoraInicio: fila.cita.fechaHoraInicio,
                tratamiento: fila.cita.tipoTratamiento.nombre,
              },
      })),
    };
  }

  async referenciasValidas(
    pacienteId: string,
    citaId: string | null,
  ): Promise<boolean> {
    if (citaId === null) {
      return (
        (await this.prisma.paciente.count({ where: { id: pacienteId } })) === 1
      );
    }

    // La cita tiene que ser DE ESTE paciente: la FK del ledger solo comprueba
    // que exista, y un abono colgado de la cita de otro descuadraria dos cuentas.
    return (
      (await this.prisma.cita.count({ where: { id: citaId, pacienteId } })) ===
      1
    );
  }
}
