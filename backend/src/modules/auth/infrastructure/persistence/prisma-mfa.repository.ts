import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  EstadoMfa,
  MfaRepositoryPort,
} from '../../domain/ports/mfa.repository.port';

@Injectable()
export class PrismaMfaRepository implements MfaRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async leerEstado(usuarioId: string): Promise<EstadoMfa | null> {
    const fila = await this.prisma.usuario.findUnique({
      where: { id: usuarioId },
      select: { mfaActivo: true, mfaSecret: true },
    });

    return fila === null
      ? null
      : { activo: fila.mfaActivo, secretoCifrado: fila.mfaSecret };
  }

  async guardarSecretoPendiente(
    usuarioId: string,
    secretoCifrado: string,
  ): Promise<boolean> {
    // `mfaActivo: false` en el WHERE: si otra pestana termino el alta entre la
    // lectura del caso de uso y esta escritura, no se pisa el secreto vigente.
    const { count } = await this.prisma.usuario.updateMany({
      where: { id: usuarioId, mfaActivo: false },
      data: { mfaSecret: secretoCifrado, mfaUltimoCodigo: null, mfaUltimoPaso: null },
    });

    return count === 1;
  }

  async activar(
    usuarioId: string,
    hashesDeRecuperacion: string[],
    secretoCifrado: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.usuario.updateMany({
        where: { id: usuarioId, mfaActivo: false, mfaSecret: secretoCifrado },
        data: { mfaActivo: true },
      });

      if (count === 0) {
        return false;
      }

      await tx.codigoRecuperacion.createMany({
        data: hashesDeRecuperacion.map((codigoHash) => ({
          usuarioId,
          codigoHash,
        })),
      });

      return true;
    });
  }

  async registrarCodigoUsado(
    usuarioId: string,
    paso: number,
    secretoCifrado: string,
    codigo: string,
  ): Promise<boolean> {
    const { count } = await this.prisma.usuario.updateMany({
      where: {
        id: usuarioId,
        mfaSecret: secretoCifrado,
        OR: [
          { mfaUltimoPaso: { lt: paso } },
          {
            mfaUltimoPaso: null,
            OR: [{ mfaUltimoCodigo: null }, { mfaUltimoCodigo: { not: codigo } }],
          },
        ],
      },
      data: { mfaUltimoPaso: paso, mfaUltimoCodigo: null },
    });

    return count === 1;
  }

  async consumirCodigoDeRecuperacion(
    usuarioId: string,
    codigoHash: string,
  ): Promise<boolean> {
    const { count } = await this.prisma.codigoRecuperacion.updateMany({
      where: { usuarioId, codigoHash, usadoEn: null },
      data: { usadoEn: new Date() },
    });

    return count === 1;
  }
}
