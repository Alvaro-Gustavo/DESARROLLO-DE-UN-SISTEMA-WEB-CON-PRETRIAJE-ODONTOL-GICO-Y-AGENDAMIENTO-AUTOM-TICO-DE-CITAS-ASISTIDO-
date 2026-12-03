import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import {
  AvisoGuardado,
  BandejaDeAvisosPort,
  NuevoAviso,
} from '../domain/ports/bandeja-de-avisos.port';

@Injectable()
export class PrismaBandejaDeAvisosRepository implements BandejaDeAvisosPort {
  constructor(private readonly prisma: PrismaService) {}

  private alcance(usuarioId: string): Prisma.AvisoEnAppWhereInput {
    return {
      usuarioId,
      OR: [
        { tipo: { not: 'PRETRIAJE_ADJUNTO' } },
        {
          tipo: 'PRETRIAJE_ADJUNTO',
          usuario: { rol: 'ODONTOLOGO', activo: true },
        },
      ],
    };
  }

  async guardar(avisos: readonly NuevoAviso[]): Promise<AvisoGuardado[]> {
    if (avisos.length === 0) {
      return [];
    }

    // `createManyAndReturn` y no un bucle de `create`: un aviso «a recepcion»
    // son tantas filas como recepcionistas, y se escriben en una sola sentencia.
    return this.prisma.avisoEnApp.createManyAndReturn({
      skipDuplicates: true,
      data: avisos.map((a) => ({
        usuarioId: a.usuarioId,
        tipo: a.tipo,
        titulo: a.titulo,
        mensaje: a.mensaje,
        citaId: a.citaId,
      })),
    });
  }

  async recepcionistasActivas(): Promise<string[]> {
    const filas = await this.prisma.usuario.findMany({
      where: { rol: 'RECEPCIONISTA', activo: true },
      select: { id: true },
    });

    return filas.map((f) => f.id);
  }

  listar(usuarioId: string, limite: number): Promise<AvisoGuardado[]> {
    return this.prisma.avisoEnApp.findMany({
      where: this.alcance(usuarioId),
      orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
      take: limite,
    });
  }

  contarNoLeidos(usuarioId: string): Promise<number> {
    return this.prisma.avisoEnApp.count({
      where: { ...this.alcance(usuarioId), leidoEn: null },
    });
  }

  async marcarLeido(usuarioId: string, avisoId: string): Promise<boolean> {
    const existe = await this.prisma.avisoEnApp.count({
      where: { ...this.alcance(usuarioId), id: avisoId },
    });

    if (existe === 0) {
      return false;
    }

    await this.prisma.avisoEnApp.updateMany({
      where: { ...this.alcance(usuarioId), id: avisoId, leidoEn: null },
      data: { leidoEn: new Date() },
    });

    return true;
  }

  async marcarTodosLeidos(usuarioId: string): Promise<number> {
    const { count } = await this.prisma.avisoEnApp.updateMany({
      where: { ...this.alcance(usuarioId), leidoEn: null },
      data: { leidoEn: new Date() },
    });

    return count;
  }
}
