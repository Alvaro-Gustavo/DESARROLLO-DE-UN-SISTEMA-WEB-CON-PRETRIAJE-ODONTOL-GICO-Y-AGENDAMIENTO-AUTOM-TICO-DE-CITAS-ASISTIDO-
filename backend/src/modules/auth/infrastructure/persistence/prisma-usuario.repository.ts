import { Injectable } from '@nestjs/common';
import type { Usuario as UsuarioPrisma } from '@prisma/client';

import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import { RolUsuario, Usuario } from '../../domain/entities/usuario.entity';
import { UsuarioRepositoryPort } from '../../domain/ports/usuario.repository.port';
import { Email } from '../../domain/value-objects/email.vo';

/**
 * Adaptador de persistencia con Prisma.
 *
 * Esta clase es la UNICA del modulo Auth que conoce @prisma/client. Su trabajo
 * es traducir en ambos sentidos entre la fila de la base y la entidad de
 * dominio, de modo que el dominio nunca vea un tipo generado por el ORM.
 */
@Injectable()
export class PrismaUsuarioRepository implements UsuarioRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async buscarPorEmail(email: Email): Promise<Usuario | null> {
    // La columna es CITEXT, asi que la comparacion ya es case-insensitive en
    // el motor; el value object ademas normaliza a minusculas.
    const fila = await this.prisma.usuario.findUnique({
      where: { email: email.valor },
    });

    return fila === null ? null : this.aDominio(fila);
  }

  async buscarPorId(id: string): Promise<Usuario | null> {
    const fila = await this.prisma.usuario.findUnique({ where: { id } });
    return fila === null ? null : this.aDominio(fila);
  }

  async buscarPorFacebook(identidadFacebook: string): Promise<Usuario | null> {
    const fila = await this.prisma.usuario.findUnique({
      where: { identidadFacebook },
    });
    return fila === null ? null : this.aDominio(fila);
  }

  async registrarIntentoFallido(usuarioId: string, ahora: Date): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM usuarios WHERE id = ${usuarioId}::uuid FOR UPDATE
      `;
      const fila = await tx.usuario.findUnique({ where: { id: usuarioId } });
      if (fila === null || !fila.activo) {
        return;
      }

      const actualizado = this.aDominio(fila).registrarIntentoFallido(ahora);
      await tx.usuario.update({
        where: { id: usuarioId },
        data: {
          intentosFallidos: actualizado.intentosFallidos,
          bloqueadoHasta: actualizado.bloqueadoHasta,
        },
      });
    });
  }

  async actualizarEstadoAutenticacion(usuario: Usuario): Promise<void> {
    await this.prisma.usuario.update({
      where: { id: usuario.id },
      data: {
        intentosFallidos: usuario.intentosFallidos,
        bloqueadoHasta: usuario.bloqueadoHasta,
      },
    });
  }

  async actualizarPasswordHash(
    usuarioId: string,
    passwordHash: string,
  ): Promise<void> {
    await this.prisma.usuario.update({
      where: { id: usuarioId },
      data: { passwordHash },
    });
  }

  /**
   * Fila de Prisma -> entidad de dominio.
   *
   * El enum de Prisma y el del dominio tienen los mismos valores pero son
   * tipos distintos a proposito (ver el comentario en usuario.entity.ts). La
   * conversion se hace aqui, que es la frontera.
   */
  private aDominio(fila: UsuarioPrisma): Usuario {
    return new Usuario({
      id: fila.id,
      email: Email.crear(fila.email),
      passwordHash: fila.passwordHash,
      rol: RolUsuario[fila.rol],
      activo: fila.activo,
      mfaActivo: fila.mfaActivo,
      intentosFallidos: fila.intentosFallidos,
      bloqueadoHasta: fila.bloqueadoHasta,
    });
  }
}
