import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  DirectorioDeEquipoPort,
  ProfesionalPublico,
} from '../../domain/ports/directorio-de-equipo.port';

/**
 * Adaptador del directorio publico. TODO VA EN `select` EXPLICITO.
 *
 * Es una lectura anonima: lo que no esta en el `select` no sale de PostgreSQL,
 * y por tanto no puede acabar en la respuesta por un mapeo descuidado. Ni
 * `usuario_id`, ni `numero_colegiatura`, ni `precio_base`.
 *
 * Una sola consulta con la relacion anidada: Prisma la resuelve con un segundo
 * SELECT ... WHERE doctor_id IN (...), no con uno por doctor.
 */
@Injectable()
export class PrismaDirectorioDeEquipoRepository
  implements DirectorioDeEquipoPort
{
  constructor(private readonly prisma: PrismaService) {}

  async listar(): Promise<readonly ProfesionalPublico[]> {
    const filas = await this.prisma.doctor.findMany({
      // Una cuenta desactivada no se presenta al publico.
      where: { usuario: { activo: true } },
      select: {
        id: true,
        nombrePublico: true,
        especialidad: true,
        descripcionCorta: true,
        fotoUrl: true,
        tiposTratamiento: {
          where: { activo: true },
          select: {
            id: true,
            nombre: true,
            duracionMinutos: true,
            imagenUrl: true,
          },
          orderBy: [{ nombre: 'asc' }, { id: 'asc' }],
        },
      },
      // Los que tienen nombre primero, alfabetico; el id desempata estable.
      orderBy: [
        { nombrePublico: { sort: 'asc', nulls: 'last' } },
        { id: 'asc' },
      ],
    });

    return filas.map((fila) => ({
      id: fila.id,
      nombrePublico: fila.nombrePublico,
      especialidad: fila.especialidad,
      descripcionCorta: fila.descripcionCorta,
      fotoUrl: fila.fotoUrl,
      tratamientos: fila.tiposTratamiento,
    }));
  }
}
