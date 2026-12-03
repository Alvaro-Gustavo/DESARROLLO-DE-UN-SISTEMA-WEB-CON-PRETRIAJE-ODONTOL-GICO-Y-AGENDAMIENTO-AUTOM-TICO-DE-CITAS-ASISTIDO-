import { Inject, Injectable } from '@nestjs/common';

import { Solicitante, esPersonal } from '../../../../shared/domain/solicitante';
import { Doctor } from '../../domain/entities/doctor.entity';
import { DoctorNoEncontradoError } from '../../domain/errors/doctores.errors';
import {
  DOCTOR_REPOSITORY,
  DoctorRepositoryPort,
} from '../../domain/ports/doctor.repository.port';

/**
 * Consulta de un perfil profesional concreto.
 *
 * Aqui vive la autorizacion a nivel de RECURSO, que ningun guard puede cubrir:
 * RolesGuard sabe que rol puede entrar al endpoint, pero no si el perfil
 * pedido es el suyo. Para saberlo hay que cargarlo primero (ASVS V4.1.3).
 */
@Injectable()
export class ObtenerDoctorUseCase {
  constructor(
    @Inject(DOCTOR_REPOSITORY)
    private readonly doctores: DoctorRepositoryPort,
  ) {}

  async ejecutar(id: string, solicitante: Solicitante): Promise<Doctor> {
    const doctor = await this.doctores.buscarPorId(id);

    if (doctor === null) {
      throw new DoctorNoEncontradoError();
    }

    // Mismo criterio que en Pacientes: 404 y NO 403 cuando el perfil existe
    // pero es de otro. Un 403 confirmaria que ese id corresponde a un doctor
    // real, que es la informacion que busca quien enumera identificadores
    // ajenos (IDOR, ASVS V4.1.1). Desde fuera, "no existe" y "no es tuyo" deben
    // ser indistinguibles.
    //
    // Un PACIENTE cae en esta rama siempre: no es personal y ningun perfil de
    // doctor le pertenece.
    if (!esPersonal(solicitante) && !doctor.perteneceA(solicitante.usuarioId)) {
      throw new DoctorNoEncontradoError();
    }

    return doctor;
  }
}
