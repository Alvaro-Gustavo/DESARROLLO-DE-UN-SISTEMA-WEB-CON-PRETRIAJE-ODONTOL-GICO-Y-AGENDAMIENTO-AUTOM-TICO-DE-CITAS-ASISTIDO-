import { Inject, Injectable } from '@nestjs/common';

import { Doctor } from '../../domain/entities/doctor.entity';
import {
  DOCTOR_REPOSITORY,
  DoctorRepositoryPort,
} from '../../domain/ports/doctor.repository.port';
import { Especialidad } from '../../domain/value-objects/especialidad.vo';
import { NumeroColegiatura } from '../../domain/value-objects/numero-colegiatura.vo';

export interface RegistrarDoctorComando {
  readonly usuarioId: string;
  readonly especialidad: string;
  readonly numeroColegiatura: string;
}

/**
 * Alta del perfil profesional de un odontologo.
 *
 * Reservado a SUPERADMIN, y la restriccion es mas estricta que la de Pacientes
 * a proposito: dar de alta un perfil de doctor concede autoridad clinica —quien
 * tiene perfil puede figurar como responsable de un tratamiento—. Registrar a
 * un paciente no concede nada. La comprobacion de rol la hace RolesGuard en el
 * endpoint, porque aqui no hay recurso que cargar para decidir.
 *
 * No comprueba de antemano si la cuenta ya tiene perfil ni si la matricula esta
 * tomada. Entre ese SELECT y el INSERT cabe otra peticion, asi que la unica
 * garantia real son los dos UNIQUE del motor; el adaptador traduce cada uno a
 * su error. Una comprobacion previa solo anadiria consultas y la ilusion de
 * haber cerrado la carrera.
 */
@Injectable()
export class RegistrarDoctorUseCase {
  constructor(
    @Inject(DOCTOR_REPOSITORY)
    private readonly doctores: DoctorRepositoryPort,
  ) {}

  async ejecutar(comando: RegistrarDoctorComando): Promise<Doctor> {
    // Los value objects validan al construirse y lanzan ValorInvalidoError, que
    // el filtro global traduce a 400. El DTO ya filtro la forma en el borde
    // HTTP; esto protege el dominio aunque se le llame desde un CLI o un job.
    return this.doctores.crear({
      usuarioId: comando.usuarioId,
      especialidad: Especialidad.crear(comando.especialidad),
      numeroColegiatura: NumeroColegiatura.crear(comando.numeroColegiatura),
    });
  }
}
