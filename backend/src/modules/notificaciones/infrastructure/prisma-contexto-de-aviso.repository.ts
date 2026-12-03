import { Inject, Injectable } from '@nestjs/common';
import {
  CIFRADOR,
  CifradorPort,
} from '../../fichas-clinicas/domain/ports/cifrador.port';

import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import {
  ContextoDeAviso,
  ContextoDeAvisoPort,
} from '../domain/ports/contexto-de-aviso.port';

/** Separa el contexto administrativo de la lectura clínica exclusiva del doctor. */
@Injectable()
export class PrismaContextoDeAvisoRepository implements ContextoDeAvisoPort {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CIFRADOR) private readonly cifrador: CifradorPort,
  ) {}

  async antecedenteParaDoctor(citaId: string) {
    const cita = await this.prisma.cita.findFirst({
      where: {
        id: citaId,
        triajeSesionId: { not: null },
        doctor: { usuario: { activo: true, rol: 'ODONTOLOGO' } },
      },
      select: {
        doctor: { select: { usuarioId: true } },
        triajeSesion: { select: { urgencia: true, descripcionCifrada: true } },
      },
    });
    if (!cita?.triajeSesion) return null;
    return {
      usuarioDoctorId: cita.doctor.usuarioId,
      urgencia: cita.triajeSesion.urgencia,
      descripcion: cita.triajeSesion.descripcionCifrada
        ? this.cifrador.descifrar(
            Buffer.from(cita.triajeSesion.descripcionCifrada),
          )
        : null,
    };
  }

  async contextoDe(citaId: string): Promise<ContextoDeAviso | null> {
    const cita = await this.prisma.cita.findUnique({
      where: { id: citaId },
      select: {
        fechaHoraInicio: true,
        paciente: {
          select: { nombreCompleto: true, responsableUsuarioId: true },
        },
        tipoTratamiento: { select: { nombre: true } },
      },
    });

    return cita === null
      ? null
      : {
          responsableId: cita.paciente.responsableUsuarioId,
          pacienteNombre: cita.paciente.nombreCompleto,
          tratamiento: cita.tipoTratamiento.nombre,
          inicio: cita.fechaHoraInicio,
        };
  }
}
