import { Inject, Injectable } from '@nestjs/common';
import {
  CIFRADOR,
  CifradorPort,
} from '../../../fichas-clinicas/domain/ports/cifrador.port';

import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  ResumenClinicoDeTriaje,
  TriajeDeCitaPort,
} from '../../domain/ports/triaje-de-cita.port';

/**
 * Lectura de `triaje_sesiones` desde el modulo de citas.
 *
 * PROYECCION EXPLICITA EN LAS DOS CONSULTAS. `titularDeLaSesion` lee una sola
 * columna, `paciente_id`: comprobar la titularidad no necesita saber que dijo el
 * clasificador, y no traerlo es la forma de que no pueda filtrarse por ningun
 * camino. `resumenesClinicos` lee lo que el odontologo vera y nada mas.
 */
@Injectable()
export class PrismaTriajeDeCitaRepository implements TriajeDeCitaPort {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CIFRADOR) private readonly cifrador: CifradorPort,
  ) {}

  async titularDeLaSesion(
    triajeSesionId: string,
  ): Promise<{ readonly pacienteId: string | null } | null> {
    return this.prisma.triajeSesion.findUnique({
      where: { id: triajeSesionId },
      select: { pacienteId: true },
    });
  }

  async resumenesClinicos(
    triajeSesionIds: readonly string[],
    doctorId: string,
  ): Promise<ReadonlyMap<string, ResumenClinicoDeTriaje>> {
    if (triajeSesionIds.length === 0) {
      return new Map();
    }

    const filas = await this.prisma.triajeSesion.findMany({
      where: {
        id: { in: [...triajeSesionIds] },
        citas: { some: { doctorId } },
      },
      select: {
        id: true,
        descripcionCifrada: true,
        urgencia: true,
        especialidadSugerida: true,
        resumenClasificacion: true,
        creadoEn: true,
      },
    });

    return new Map(
      filas.map((fila) => {
        // `resumen_clasificacion` es la salida del clasificador y la traza de
        // redacciones (recuentos). Al odontologo solo le sirve el razonamiento.
        const resumen = (fila.resumenClasificacion ?? {}) as {
          razonamientoOrientativo?: unknown;
        };

        return [
          fila.id,
          {
            referencia: fila.id,
            descripcionOriginal: fila.descripcionCifrada
              ? this.cifrador.descifrar(Buffer.from(fila.descripcionCifrada))
              : null,
            urgencia: fila.urgencia,
            especialidadSugerida: fila.especialidadSugerida,
            razonamientoOrientativo:
              typeof resumen.razonamientoOrientativo === 'string'
                ? resumen.razonamientoOrientativo
                : '',
            clasificadoEn: fila.creadoEn,
          },
        ];
      }),
    );
  }
}
