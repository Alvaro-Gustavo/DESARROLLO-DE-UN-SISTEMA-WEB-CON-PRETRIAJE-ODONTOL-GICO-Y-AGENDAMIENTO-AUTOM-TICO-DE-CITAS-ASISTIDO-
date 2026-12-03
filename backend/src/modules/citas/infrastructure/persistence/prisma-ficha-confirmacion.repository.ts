import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  FichaConfirmacion,
  FichaConfirmacionPort,
} from '../../domain/ports/ficha-confirmacion.port';

@Injectable()
export class PrismaFichaConfirmacionRepository implements FichaConfirmacionPort {
  constructor(private readonly prisma: PrismaService) {}

  async consultarPropias(
    ids: readonly string[],
    pacienteId?: string,
  ): Promise<ReadonlyMap<string, FichaConfirmacion>> {
    const filas = await this.prisma.cita.findMany({
      where: {
        id: { in: [...ids] },
        pacienteId,
        estado: { in: ['AGENDADA', 'CONFIRMADA', 'CHECKIN', 'EN_ATENCION'] },
      },
      select: {
        id: true,
        porcentajePago: true,
        precioConfirmado: true,
        adelantoConfirmado: true,
        pagoConfirmadoEn: true,
        paciente: { select: { nombreCompleto: true } },
        doctor: { select: { nombrePublico: true, especialidad: true } },
        tipoTratamiento: { select: { nombre: true } },
        notificaciones: {
          where: { tipo: 'PAGO_CONFIRMADO' },
          select: { creadoEn: true },
          orderBy: { creadoEn: 'asc' },
          take: 1,
        },
        transacciones: {
          where: { tipoMovimiento: 'PAGO' },
          select: { monto: true },
          orderBy: { registradoEn: 'asc' },
          take: 1,
        },
      },
    });
    const fichas = new Map<string, FichaConfirmacion>();
    for (const fila of filas) {
      const verificado =
        fila.pagoConfirmadoEn ?? fila.notificaciones[0]?.creadoEn;
      if (!verificado) continue; // AGENDADA por recepción no demuestra un pago.
      const adelanto =
        fila.adelantoConfirmado ?? fila.transacciones[0]?.monto.abs() ?? null;
      const total = fila.precioConfirmado;
      fichas.set(fila.id, {
        porcentaje: fila.porcentajePago ?? 30,
        paciente: fila.paciente.nombreCompleto,
        tratamiento: fila.tipoTratamiento.nombre,
        profesional: fila.doctor.nombrePublico,
        especialidad: fila.doctor.especialidad,
        total: total?.toFixed(2) ?? null,
        adelanto: adelanto?.toFixed(2) ?? null,
        saldo: total && adelanto ? total.minus(adelanto).toFixed(2) : null,
        verificadoEn: verificado.toISOString(),
      });
    }
    return fichas;
  }
}
