import { Inject, Injectable } from '@nestjs/common';

import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { Solicitante, esPersonal } from '../../../../shared/domain/solicitante';
import { Cita } from '../../domain/entities/cita.entity';
import { CitaNoEncontradaError } from '../../domain/errors/citas.errors';
import {
  CITA_REPOSITORY,
  CitaRepositoryPort,
} from '../../domain/ports/cita.repository.port';
import { alcanzaLaCita } from '../agenda-propia';
import {
  PERFIL_PACIENTE_REPOSITORY,
  PerfilPacientePort,
} from '../../../../shared/domain/ports/perfil-paciente.port';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';

/**
 * Consulta de una cita concreta.
 *
 * USO JUSTIFICADO DE `esPersonal()`. Tras el bug del modulo de Doctores, este
 * helper no se hereda: cada modulo debe razonar su propio conjunto. Aqui el
 * conjunto amplio SI es el correcto, y por tres motivos distintos:
 *
 *   - RECEPCIONISTA agenda, reprograma y cobra: necesita la agenda completa.
 *   - ODONTOLOGO ve SUS citas, no las de sus colegas: desde el 2026-10-09 la
 *     agenda ajena le responde 404. Ver `agenda-propia.ts`.
 *   - SUPERADMIN administra.
 *
 * La agenda de una clinica es informacion operativa compartida, no un
 * expediente individual. Es lo contrario del caso de Pacientes, donde cada
 * ficha pertenece a una persona.
 *
 * El PACIENTE consulta únicamente su cita: se resuelve su ficha desde el token.
 * Una cita ajena o una cuenta sin ficha recibe el mismo 404 que un ID inexistente.
 */
@Injectable()
export class ObtenerCitaUseCase {
  constructor(
    @Inject(CITA_REPOSITORY)
    private readonly citas: CitaRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfilesDeDoctor: PerfilDoctorPort,
    @Inject(PERFIL_PACIENTE_REPOSITORY)
    private readonly perfilesDePaciente: PerfilPacientePort,
  ) {}

  async ejecutar(id: string, solicitante: Solicitante): Promise<Cita> {
    const cita = await this.citas.buscarPorId(id);

    if (cita === null) {
      throw new CitaNoEncontradaError();
    }

    // 404 y NO 403: un 403 confirmaria que ese id corresponde a una cita real,
    // que es la informacion que busca quien enumera identificadores ajenos
    // (IDOR, ASVS V4.1.1). Para quien no es personal, "no existe" y "no puedes
    // verla" deben ser indistinguibles.
    if (solicitante.rol === RolUsuario.PACIENTE) {
      const propio = await this.perfilesDePaciente.resolverPacienteIdPorUsuario(
        solicitante.usuarioId,
      );
      if (propio !== cita.pacienteId) throw new CitaNoEncontradaError();
      return cita;
    }
    if (!esPersonal(solicitante)) {
      throw new CitaNoEncontradaError();
    }

    // La cita de un colega: el mismo 404, por el mismo motivo.
    if (
      !(await alcanzaLaCita(this.perfilesDeDoctor, solicitante, cita.doctorId))
    ) {
      throw new CitaNoEncontradaError();
    }

    return cita;
  }
}
