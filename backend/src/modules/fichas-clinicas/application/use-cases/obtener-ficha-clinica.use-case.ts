import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { FichaClinica } from '../../domain/entities/ficha-clinica.entity';
import { FichaClinicaNoEncontradaError } from '../../domain/errors/fichas-clinicas.errors';
import {
  FICHA_CLINICA_REPOSITORY,
  FichaClinicaRepositoryPort,
} from '../../domain/ports/ficha-clinica.repository.port';
import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { resolverDoctorIdObligatorio } from '../resolver-doctor';
import { esAuditor, tieneAccesoClinico } from '../visibilidad';

/**
 * Lectura de una ficha clinica concreta, con su diagnostico y sus notas
 * descifrados.
 *
 * Es el punto del sistema donde el aislamiento por IDOR importa mas, porque lo
 * que hay al otro lado es dato de salud. La regla implementa literalmente el
 * COMMENT auditado de la tabla —"acceso EXCLUSIVO al doctor_id asignado +
 * SuperAdmin en modo auditoria"— y es MAS ESTRICTA que la de cualquier modulo
 * anterior: ni siquiera el resto del personal clinico entra.
 *
 * LOS TRES RECHAZOS SON UN 404 IDENTICO, y esa uniformidad es el punto:
 *
 *   - la ficha no existe
 *   - existe pero la firmo otro doctor
 *   - quien pregunta no tiene acceso clinico en absoluto
 *
 * Un 403 en el segundo caso confirmaria que ese identificador corresponde a una
 * ficha real de un paciente real, que es exactamente lo que busca quien enumera
 * identificadores ajenos (IDOR, ASVS V4.1.1). Aqui esa confirmacion no es un
 * detalle: revelar que existe una ficha clinica ya es revelar que esa persona
 * fue atendida.
 */
@Injectable()
export class ObtenerFichaClinicaUseCase {
  constructor(
    @Inject(FICHA_CLINICA_REPOSITORY)
    private readonly fichas: FichaClinicaRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
  ) {}

  async ejecutar(
    id: string,
    solicitante: Solicitante,
  ): Promise<FichaClinica> {
    if (!tieneAccesoClinico(solicitante)) {
      throw new FichaClinicaNoEncontradaError();
    }

    const ficha = await this.fichas.buscarPorId(id);

    if (ficha === null) {
      throw new FichaClinicaNoEncontradaError();
    }

    // Modo auditoria: el SUPERADMIN lee cualquier ficha. Es la unica excepcion
    // que admite el COMMENT de la tabla, y existe para que un incidente pueda
    // investigarse. No le habilita a escribir: eso lo impide
    // RegistrarFichaClinicaUseCase.
    if (esAuditor(solicitante)) {
      return ficha;
    }

    const doctorId = await resolverDoctorIdObligatorio(
      this.perfiles,
      solicitante.usuarioId,
    );

    if (!ficha.esDelDoctor(doctorId)) {
      throw new FichaClinicaNoEncontradaError();
    }

    return ficha;
  }
}
