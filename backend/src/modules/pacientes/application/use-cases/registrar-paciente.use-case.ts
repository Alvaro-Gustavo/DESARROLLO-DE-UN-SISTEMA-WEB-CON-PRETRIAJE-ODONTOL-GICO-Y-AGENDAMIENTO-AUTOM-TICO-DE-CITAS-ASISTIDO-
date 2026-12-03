import { Inject, Injectable } from '@nestjs/common';
import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';

import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';
import { Paciente } from '../../domain/entities/paciente.entity';
import {
  PACIENTE_REPOSITORY,
  PacienteRepositoryPort,
} from '../../domain/ports/paciente.repository.port';
import { FechaNacimiento } from '../../domain/value-objects/fecha-nacimiento.vo';
import { NombreCompleto } from '../../domain/value-objects/nombre-completo.vo';
import { TelefonoContacto } from '../../domain/value-objects/telefono-contacto.vo';

export interface RegistrarPacienteComando {
  readonly usuarioId?: string;
  readonly registroPresencial?: boolean;
  readonly nombreCompleto: string;
  /** ISO `YYYY-MM-DD`. */
  readonly fechaNacimiento: string;
  readonly telefonoContacto: string | null;
}

/**
 * Alta de la ficha de un paciente.
 *
 * Solo lo ejecuta el personal de recepcion; la comprobacion de rol la hace
 * RolesGuard en el endpoint, porque aqui no hay recurso que cargar para
 * decidir: basta el rol.
 *
 * No comprueba de antemano si la cuenta ya tiene ficha. Entre ese SELECT y el
 * INSERT cabe otra peticion, asi que la unica garantia real es el UNIQUE de
 * pacientes.usuario_id; el adaptador traduce ese choque a
 * PacienteYaRegistradoError. Una comprobacion previa solo anadiria una consulta
 * y la ilusion de haber cerrado la carrera.
 */
@Injectable()
export class RegistrarPacienteUseCase {
  constructor(
    @Inject(PACIENTE_REPOSITORY)
    private readonly pacientes: PacienteRepositoryPort,
    @Inject(RELOJ)
    private readonly reloj: RelojPort,
  ) {}

  async ejecutar(comando: RegistrarPacienteComando): Promise<Paciente> {
    const ahora = this.reloj.ahora();
    if (!comando.usuarioId && !comando.registroPresencial)
      throw new ValorInvalidoError(
        'La cuenta es obligatoria salvo en el registro presencial',
      );

    // Los value objects validan al construirse y lanzan ValorInvalidoError,
    // que el filtro global traduce a 400. El DTO ya filtro la forma en el borde
    // HTTP; esto protege el dominio aunque se le llame desde un CLI o un job.
    return this.pacientes.crear({
      usuarioId: comando.usuarioId ?? null,
      registroPresencial: comando.registroPresencial ?? false,
      nombreCompleto: NombreCompleto.crear(comando.nombreCompleto),
      fechaNacimiento: FechaNacimiento.crear(comando.fechaNacimiento, ahora),
      telefonoContacto:
        comando.telefonoContacto === null
          ? null
          : TelefonoContacto.crear(comando.telefonoContacto),
    });
  }
}
