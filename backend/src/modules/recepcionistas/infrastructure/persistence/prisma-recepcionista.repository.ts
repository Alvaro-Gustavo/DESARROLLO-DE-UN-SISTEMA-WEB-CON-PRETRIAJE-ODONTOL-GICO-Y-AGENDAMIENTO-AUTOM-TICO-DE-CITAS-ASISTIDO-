import { Injectable } from '@nestjs/common';
import { Prisma, Recepcionista as RecepcionistaPrisma } from '@prisma/client';

import { PaginaDe } from '../../../../shared/domain/pagina';
import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  DatosNuevoRecepcionista,
  Recepcionista,
} from '../../domain/entities/recepcionista.entity';
import {
  RecepcionistaNoEncontradoError,
  RecepcionistaYaExisteError,
} from '../../domain/errors/recepcionistas.errors';
import {
  CriteriosListadoRecepcionistas,
  RecepcionistaRepositoryPort,
} from '../../domain/ports/recepcionista.repository.port';

/** Violacion de restriccion UNIQUE. */
const P2002_UNIQUE = 'P2002';
/** La fila a actualizar o borrar no existe. */
const P2025_NO_ENCONTRADO = 'P2025';

/**
 * Adaptador de persistencia de Recepcionistas con Prisma.
 *
 * Unica clase del modulo que conoce @prisma/client. Traduce entre la fila
 * `recepcionistas` y la entidad de dominio, y traduce los codigos de error del
 * ORM a errores de dominio: si un P2002 se escapara de aqui, el filtro global
 * no sabria clasificarlo y un conflicto previsto saldria al cliente como 500.
 *
 * Mas simple que el de Doctores: `recepcionistas` tiene una unica restriccion
 * UNIQUE, asi que no hace falta inspeccionar `error.meta.target` para saber
 * cual se violo.
 */
@Injectable()
export class PrismaRecepcionistaRepository
  implements RecepcionistaRepositoryPort
{
  constructor(private readonly prisma: PrismaService) {}

  async crear(datos: DatosNuevoRecepcionista): Promise<Recepcionista> {
    try {
      const fila = await this.prisma.recepcionista.create({
        data: { usuarioId: datos.usuarioId },
      });

      return this.aDominio(fila);
    } catch (error) {
      // El UNIQUE de usuario_id es la unica garantia real contra el doble
      // perfil: el caso de uso no comprueba antes porque entre el SELECT y el
      // INSERT cabe otra peticion.
      if (this.esCodigoPrisma(error, P2002_UNIQUE)) {
        throw new RecepcionistaYaExisteError();
      }
      throw error;
    }
  }

  async buscarPorId(id: string): Promise<Recepcionista | null> {
    const fila = await this.prisma.recepcionista.findUnique({ where: { id } });
    return fila === null ? null : this.aDominio(fila);
  }

  async buscarPorUsuarioId(usuarioId: string): Promise<Recepcionista | null> {
    const fila = await this.prisma.recepcionista.findUnique({
      where: { usuarioId },
    });
    return fila === null ? null : this.aDominio(fila);
  }

  async listar(
    criterios: CriteriosListadoRecepcionistas,
  ): Promise<PaginaDe<Recepcionista>> {
    // La pagina del puerto es 1-based porque es lo que ve el cliente; aqui se
    // traduce a OFFSET, que es 0-based. Esta es la unica capa que conoce SQL.
    const saltar = (criterios.pagina - 1) * criterios.tamanoPagina;

    // $transaction para que el total y la pagina se lean de forma consistente:
    // sin ella, un alta entre ambas consultas devolveria un `total` que no
    // corresponde a los items servidos.
    const [total, filas] = await this.prisma.$transaction([
      this.prisma.recepcionista.count(),
      this.prisma.recepcionista.findMany({
        skip: saltar,
        take: criterios.tamanoPagina,
        // Orden estable y determinista: sin ORDER BY, PostgreSQL no garantiza
        // el mismo orden entre paginas y un registro podria repetirse en dos
        // paginas o no aparecer en ninguna.
        //
        // Se ordena por fecha de alta, que es el unico dato con significado del
        // modelo. El id desempata las altas del mismo instante — posible,
        // porque la precision de timestamptz(6) no garantiza unicidad.
        orderBy: [{ creadoEn: 'asc' }, { id: 'asc' }],
      }),
    ]);

    return {
      items: filas.map((fila) => this.aDominio(fila)),
      total,
      pagina: criterios.pagina,
      tamanoPagina: criterios.tamanoPagina,
    };
  }

  async eliminar(id: string): Promise<void> {
    try {
      await this.prisma.recepcionista.delete({ where: { id } });
    } catch (error) {
      // No es idempotente a proposito, a diferencia de revocarPorHash en
      // refresh tokens: borrar un perfil que ya no existe es sintoma de que el
      // cliente opera sobre una vista obsoleta, y merece saberlo.
      if (this.esCodigoPrisma(error, P2025_NO_ENCONTRADO)) {
        throw new RecepcionistaNoEncontradoError();
      }
      throw error;
    }
  }

  /**
   * Fila de Prisma -> entidad de dominio.
   *
   * Usa `reconstituir` y NO `crear`: la lectura no revalida. Una fila escrita
   * por una carga historica, o bajo una version anterior de las reglas, tiene
   * que poder LEERSE aunque hoy no pasaria la validacion.
   */
  private aDominio(fila: RecepcionistaPrisma): Recepcionista {
    return Recepcionista.reconstituir({
      id: fila.id,
      usuarioId: fila.usuarioId,
      creadoEn: fila.creadoEn,
    });
  }

  private esCodigoPrisma(error: unknown, codigo: string): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === codigo
    );
  }
}
