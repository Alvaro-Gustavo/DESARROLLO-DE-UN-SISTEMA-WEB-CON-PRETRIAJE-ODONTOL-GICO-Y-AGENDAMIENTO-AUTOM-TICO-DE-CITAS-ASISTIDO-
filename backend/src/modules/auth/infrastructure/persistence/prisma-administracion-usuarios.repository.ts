import { Injectable } from '@nestjs/common';
import {
  Prisma,
  RolUsuario as RolUsuarioPrisma,
  type Usuario as UsuarioPrisma,
} from '@prisma/client';

import { PaginaDe } from '../../../../shared/domain/pagina';
import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import { RolUsuario, Usuario } from '../../domain/entities/usuario.entity';
import {
  CorreoYaRegistradoError,
  UltimoSuperadminError,
} from '../../domain/errors/usuarios.errors';
import {
  AdministracionUsuariosRepositoryPort,
  CriteriosListadoUsuarios,
  DatosNuevaCuenta,
} from '../../domain/ports/administracion-usuarios.repository.port';
import { Email } from '../../domain/value-objects/email.vo';

/** Violacion de restriccion UNIQUE. */
const P2002_UNIQUE = 'P2002';

/**
 * Adaptador Prisma de la administracion de cuentas.
 *
 * Unica clase de esta funcionalidad que conoce @prisma/client y SQL. Traduce el
 * P2002 del correo a un error de dominio y concentra las dos garantias que no
 * pueden vivir en el caso de uso (ver `guardarCambioAdministrativo`).
 */
@Injectable()
export class PrismaAdministracionUsuariosRepository implements AdministracionUsuariosRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async crear(datos: DatosNuevaCuenta): Promise<Usuario> {
    try {
      const fila = await this.prisma.usuario.create({
        data: {
          email: datos.email.valor,
          rol: RolUsuarioPrisma[datos.rol],
          passwordHash: datos.passwordHash,
          identidadFacebook: datos.identidadFacebook,
        },
      });

      return this.aDominio(fila);
    } catch (error) {
      // `email` es la unica columna UNIQUE que puede chocar en un alta: el id lo
      // genera la base. No hace falta inspeccionar `meta.target`.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === P2002_UNIQUE
      ) {
        throw new CorreoYaRegistradoError();
      }
      throw error;
    }
  }

  async buscarPorId(id: string): Promise<Usuario | null> {
    const fila = await this.prisma.usuario.findUnique({ where: { id } });
    return fila === null ? null : this.aDominio(fila);
  }

  async listar(
    criterios: CriteriosListadoUsuarios,
  ): Promise<PaginaDe<Usuario>> {
    const donde: Prisma.UsuarioWhereInput = {
      ...(criterios.rol !== undefined && {
        rol: RolUsuarioPrisma[criterios.rol],
      }),
      ...(criterios.activo !== undefined && { activo: criterios.activo }),
      ...(criterios.texto !== undefined && {
        email: { contains: criterios.texto, mode: 'insensitive' },
      }),
      ...(criterios.sinPerfil === true && {
        doctor: { is: null },
        recepcionista: { is: null },
        paciente: { is: null },
      }),
    };

    const [total, filas] = await this.prisma.$transaction([
      this.prisma.usuario.count({ where: donde }),
      this.prisma.usuario.findMany({
        where: donde,
        skip: (criterios.pagina - 1) * criterios.tamanoPagina,
        take: criterios.tamanoPagina,
        // El correo es lo que el administrador busca con la vista; el id
        // desempata para que el orden entre paginas sea estable.
        orderBy: [{ email: 'asc' }, { id: 'asc' }],
      }),
    ]);

    return {
      items: filas.map((fila) => this.aDominio(fila)),
      total,
      pagina: criterios.pagina,
      tamanoPagina: criterios.tamanoPagina,
    };
  }

  async guardarCambioAdministrativo(usuario: Usuario): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      /*
        POR QUE `FOR UPDATE` SOBRE TODOS LOS SUPERADMIN ACTIVOS

        La regla "queda al menos uno" no se puede comprobar con un recuento
        previo. Con dos administradores, A desactiva a B mientras B desactiva a
        A: cada transaccion cuenta y ve al otro todavia activo —el cambio ajeno
        no esta confirmado—, las dos pasan y la clinica se queda sin ninguno.

        Bloquear las filas de los administradores activos al empezar serializa
        esas dos transacciones: la segunda espera, y al continuar ya ve el cambio
        de la primera y el recuento final da 0. Se bloquea en TODO cambio
        administrativo, no solo en los de rol o estado: el coste es minimo (los
        administradores son un punado de filas) y asi ninguna via nueva puede
        olvidarse de hacerlo.
      */
      await tx.$queryRaw`
        SELECT id FROM usuarios
         WHERE rol = 'SUPERADMIN' AND activo = true
           FOR UPDATE`;

      await tx.usuario.update({
        where: { id: usuario.id },
        data: {
          rol: RolUsuarioPrisma[usuario.rol],
          activo: usuario.activo,
          passwordHash: usuario.passwordHash,
          intentosFallidos: usuario.intentosFallidos,
          bloqueadoHasta: usuario.bloqueadoHasta,
          actualizadoEn: new Date(),
        },
      });

      const superadminsActivos = await tx.usuario.count({
        where: { rol: RolUsuarioPrisma.SUPERADMIN, activo: true },
      });

      // Lanzar dentro de la transaccion la revierte entera: ni el cambio ni la
      // revocacion de sesiones llegan a la base.
      if (superadminsActivos === 0) {
        throw new UltimoSuperadminError();
      }

      await tx.sesion.updateMany({
        where: { usuarioId: usuario.id, fechaCierre: null },
        data: { fechaCierre: new Date(), motivo: 'REVOCADA_POR_ADMIN' },
      });
      await tx.refreshToken.updateMany({
        where: { usuarioId: usuario.id, revocado: false },
        data: { revocado: true },
      });
    });
  }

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
