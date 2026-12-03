import { Inject, Injectable } from '@nestjs/common';
import {
  CIFRADOR,
  CifradorPort,
} from '../../../fichas-clinicas/domain/ports/cifrador.port';
import type {
  EspecialidadOdontologica as EspecialidadPrisma,
  Prisma,
  UrgenciaTriaje as UrgenciaPrisma,
} from '@prisma/client';

import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import type { ClasificacionDeTriaje } from '../../domain/contrato-clasificacion';
import type {
  DatosNuevaSesionTriaje,
  SesionTriaje,
  TriajeRepositoryPort,
} from '../../domain/ports/triaje.repository.port';

/**
 * Persistencia del triaje sobre PostgreSQL.
 *
 * SIN `actualizar` NI `eliminar`: la tabla es append-only por trigger. El
 * adaptador no los implementa porque el puerto no los declara, y el puerto no
 * los declara porque la base los rechazaria con SQLSTATE 23001.
 */
@Injectable()
export class PrismaTriajeRepository implements TriajeRepositoryPort {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CIFRADOR) private readonly cifrador: CifradorPort,
  ) {}

  async crear(datos: DatosNuevaSesionTriaje): Promise<SesionTriaje> {
    const fila = await this.prisma.triajeSesion.create({
      data: {
        pacienteId: datos.pacienteId ?? null,
        descripcionCifrada:
          datos.descripcionOriginal === undefined
            ? null
            : new Uint8Array(this.cifrador.cifrar(datos.descripcionOriginal)),
        urgencia: datos.clasificacion.urgencia as UrgenciaPrisma,
        especialidadSugerida: datos.clasificacion
          .especialidadSugerida as EspecialidadPrisma,
        modelo: datos.modelo,
        versionPrompt: datos.versionPrompt,
        /*
          `resumen_clasificacion` guarda la SALIDA del clasificador y la traza de
          minimizacion. El motivo original se guarda solo en la columna cifrada;
          no se mezcla con el resultado del clasificador.

          `redacciones` son recuentos por categoria, no valores. Sirven para
          demostrar que la sanitizacion ocurrio sin reescribir lo redactado.
        */
        resumenClasificacion: {
          razonamientoOrientativo: datos.clasificacion.razonamientoOrientativo,
          redacciones: datos.redacciones,
        } as Prisma.InputJsonValue,
      },
    });

    return this.aDominio(fila);
  }

  async buscarPorId(
    id: string,
    usuarioOdontologoId?: string,
  ): Promise<SesionTriaje | null> {
    const fila = await this.prisma.triajeSesion.findUnique({
      where: {
        id,
        citas:
          usuarioOdontologoId === undefined
            ? undefined
            : { some: { doctor: { usuarioId: usuarioOdontologoId } } },
      },
    });

    return fila === null ? null : this.aDominio(fila);
  }

  private aDominio(fila: {
    id: string;
    pacienteId: string | null;
    urgencia: string;
    especialidadSugerida: string;
    resumenClasificacion: Prisma.JsonValue;
    creadoEn: Date;
  }): SesionTriaje {
    const resumen = (fila.resumenClasificacion ?? {}) as {
      razonamientoOrientativo?: string;
    };

    return {
      id: fila.id,
      pacienteId: fila.pacienteId,
      clasificacion: {
        urgencia: fila.urgencia,
        especialidadSugerida: fila.especialidadSugerida,
        razonamientoOrientativo: resumen.razonamientoOrientativo ?? '',
      } as ClasificacionDeTriaje,
      creadoEn: fila.creadoEn,
    };
  }
}
