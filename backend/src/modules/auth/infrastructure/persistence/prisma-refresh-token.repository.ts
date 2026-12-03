import { Injectable } from '@nestjs/common';
import type { RefreshToken as RefreshTokenPrisma } from '@prisma/client';

import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import { RefreshToken } from '../../domain/entities/refresh-token.entity';
import {
  CrearRefreshTokenDatos,
  RefreshTokenRepositoryPort,
} from '../../domain/ports/refresh-token.repository.port';

/**
 * Adaptador de persistencia de refresh tokens con Prisma.
 *
 * Mismo criterio que PrismaUsuarioRepository: traduce entre la fila
 * `refresh_tokens` y la entidad de dominio, de modo que el caso de uso nunca
 * vea un tipo generado por el ORM.
 *
 * Nombres verificados contra prisma/schema.prisma (modelo RefreshToken,
 * @@map("refresh_tokens")): id, usuarioId, tokenHash, expiraEn, revocado,
 * creadoEn. Los @map a snake_case los resuelve Prisma; aqui se usan los
 * nombres del cliente.
 */
@Injectable()
export class PrismaRefreshTokenRepository implements RefreshTokenRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async buscarPorHash(tokenHash: string): Promise<RefreshToken | null> {
    // tokenHash es UNIQUE en el schema, de ahi el findUnique.
    const fila = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
    });

    return fila === null ? null : this.aDominio(fila);
  }

  async guardar(datos: CrearRefreshTokenDatos): Promise<RefreshToken> {
    // id y creadoEn los genera PostgreSQL (gen_random_uuid() y now()), por eso
    // el puerto recibe un DTO y devuelve la entidad ya completa.
    const fila = await this.prisma.refreshToken.create({
      data: {
        usuarioId: datos.usuarioId,
        tokenHash: datos.tokenHash,
        expiraEn: datos.expiraEn,
        sesionId: datos.sesionId,
      },
    });

    return this.aDominio(fila);
  }

  async rotar(
    anteriorId: string,
    sustituto: CrearRefreshTokenDatos,
    ahora: Date,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      if (sustituto.sesionId !== null) {
        // El cierre toma primero esta misma fila y despues revoca los tokens.
        const sesion = await tx.sesion.updateMany({
          where: {
            id: sustituto.sesionId,
            usuarioId: sustituto.usuarioId,
            fechaCierre: null,
          },
          data: { ultimoUso: ahora },
        });

        if (sesion.count === 0) {
          return false;
        }
      }

      const consumido = await tx.refreshToken.updateMany({
        where: {
          id: anteriorId,
          usuarioId: sustituto.usuarioId,
          sesionId: sustituto.sesionId,
          revocado: false,
          expiraEn: { gt: ahora },
        },
        data: { revocado: true },
      });

      if (consumido.count === 0) {
        return false;
      }

      await tx.refreshToken.create({ data: sustituto });
      return true;
    });
  }

  async revocarPorHash(tokenHash: string): Promise<void> {
    // updateMany y no update: update lanza P2025 si la fila no existe, y el
    // puerto exige que esto sea idempotente. Cerrar sesion dos veces, o con un
    // token ya caducado, no debe devolver un error.
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash },
      data: { revocado: true },
    });
  }

  async revocarTodosDelUsuario(usuarioId: string): Promise<void> {
    // Se filtra por revocado: false para no reescribir filas ya revocadas.
    // Ademas de ahorrar escrituras, deja `creadoEn` como unico rastro temporal
    // sin que una revocacion masiva toque el historico entero del usuario.
    await this.prisma.refreshToken.updateMany({
      where: { usuarioId, revocado: false },
      data: { revocado: true },
    });
  }

  /** Fila de Prisma -> entidad de dominio. Mapeo explicito, campo a campo. */
  private aDominio(fila: RefreshTokenPrisma): RefreshToken {
    return new RefreshToken({
      id: fila.id,
      usuarioId: fila.usuarioId,
      tokenHash: fila.tokenHash,
      expiraEn: fila.expiraEn,
      revocado: fila.revocado,
      creadoEn: fila.creadoEn,
      sesionId: fila.sesionId,
    });
  }
}
