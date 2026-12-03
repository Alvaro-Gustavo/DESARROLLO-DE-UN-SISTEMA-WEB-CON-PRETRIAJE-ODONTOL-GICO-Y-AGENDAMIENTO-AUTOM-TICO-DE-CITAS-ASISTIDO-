import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { Doctor } from '../../domain/entities/doctor.entity';
import { DoctorNoEncontradoError } from '../../domain/errors/doctores.errors';
import {
  DOCTOR_REPOSITORY,
  DoctorRepositoryPort,
} from '../../domain/ports/doctor.repository.port';

/**
 * "Mi perfil" para el odontologo titular.
 *
 * Existe como caso de uso aparte, igual que ObtenerMiFichaUseCase en Pacientes,
 * porque resuelve una pregunta distinta: el doctor llega identificado por su
 * usuarioId del token y NO conoce el id de su propio perfil. Obligarle a
 * conocerlo significaria exponerlo antes en algun sitio, o dejarle probar ids
 * hasta acertar.
 *
 * No admite parametros: el perfil que devuelve es siempre el del solicitante.
 * Eso lo hace inmune por construccion a pedir el de otro.
 */
@Injectable()
export class ObtenerMiPerfilUseCase {
  constructor(
    @Inject(DOCTOR_REPOSITORY)
    private readonly doctores: DoctorRepositoryPort,
  ) {}

  async ejecutar(solicitante: Solicitante): Promise<Doctor> {
    const doctor = await this.doctores.buscarPorUsuarioId(
      solicitante.usuarioId,
    );

    // Una cuenta de recepcion o de paciente no tiene perfil de doctor, y
    // tampoco lo tiene un ODONTOLOGO al que el administrador aun no ha dado de
    // alta. En los tres casos la respuesta correcta es la misma: no hay perfil
    // que devolver.
    if (doctor === null) {
      throw new DoctorNoEncontradoError();
    }

    return doctor;
  }
}
