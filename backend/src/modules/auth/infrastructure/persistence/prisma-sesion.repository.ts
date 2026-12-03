import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  DatosDeSesionNueva,
  MetodoAutenticacion,
  MotivoCierreSesion,
  ResumenDeSesion,
  SesionRepositoryPort,
} from '../../domain/ports/sesion.repository.port';

@Injectable()
export class PrismaSesionRepository implements SesionRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async abrir(datos: DatosDeSesionNueva): Promise<string> {
    const fila = await this.prisma.sesion.create({
      data: {
        usuarioId: datos.usuarioId,
        ip: datos.ip,
        navegador: datos.navegador,
        metodo: datos.metodo,
        conMfa: datos.conMfa,
      },
      select: { id: true },
    });

    return fila.id;
  }

  async estaAbierta(sesionId: string): Promise<boolean> {
    const abiertas = await this.prisma.sesion.count({
      where: { id: sesionId, fechaCierre: null },
    });

    return abiertas === 1;
  }

  async registrarUso(sesionId: string, instante: Date): Promise<void> {
    await this.prisma.sesion.updateMany({
      where: { id: sesionId, fechaCierre: null },
      data: { ultimoUso: instante },
    });
  }

  async cerrar(
    usuarioId: string,
    sesionId: string,
    motivo: MotivoCierreSesion,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      // El usuario va en el WHERE: un id de sesion ajeno no cierra nada.
      const { count } = await tx.sesion.updateMany({
        where: { id: sesionId, usuarioId, fechaCierre: null },
        data: { fechaCierre: new Date(), motivo },
      });

      if (count === 0) {
        return false;
      }

      await tx.refreshToken.updateMany({
        where: { sesionId, revocado: false },
        data: { revocado: true },
      });

      return true;
    });
  }

  async cerrarTodasDelUsuario(
    usuarioId: string,
    motivo: MotivoCierreSesion,
  ): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.sesion.updateMany({
        where: { usuarioId, fechaCierre: null },
        data: { fechaCierre: new Date(), motivo },
      });

      await tx.refreshToken.updateMany({
        where: { usuarioId, revocado: false },
        data: { revocado: true },
      });

      return count;
    });
  }

  async listarDelUsuario(
    usuarioId: string,
    limite: number,
  ): Promise<ResumenDeSesion[]> {
    const filas = await this.prisma.sesion.findMany({
      where: { usuarioId },
      orderBy: [{ fechaInicio: 'desc' }, { id: 'desc' }],
      take: limite,
    });

    return filas.map((fila) => ({
      id: fila.id,
      fechaInicio: fila.fechaInicio,
      ip: fila.ip,
      navegador: fila.navegador,
      metodo: fila.metodo as MetodoAutenticacion,
      conMfa: fila.conMfa,
      ultimoUso: fila.ultimoUso,
      fechaCierre: fila.fechaCierre,
      motivo: fila.motivo as MotivoCierreSesion | null,
    }));
  }
}
