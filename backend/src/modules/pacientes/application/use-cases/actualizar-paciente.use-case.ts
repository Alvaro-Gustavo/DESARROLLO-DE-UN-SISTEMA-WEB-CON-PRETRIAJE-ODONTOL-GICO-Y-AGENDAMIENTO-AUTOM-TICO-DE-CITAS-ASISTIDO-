import { Inject, Injectable } from '@nestjs/common';

import { Solicitante, esPersonal } from '../../../../shared/domain/solicitante';
import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';
import {
  CambiosPaciente,
  Paciente,
} from '../../domain/entities/paciente.entity';
import { PacienteNoEncontradoError } from '../../domain/errors/pacientes.errors';
import {
  PACIENTE_REPOSITORY,
  PacienteRepositoryPort,
} from '../../domain/ports/paciente.repository.port';
import { FechaNacimiento } from '../../domain/value-objects/fecha-nacimiento.vo';
import { NombreCompleto } from '../../domain/value-objects/nombre-completo.vo';
import { TelefonoContacto } from '../../domain/value-objects/telefono-contacto.vo';

/**
 * Cambios solicitados, todavia en primitivos.
 *
 * Se mantiene la distincion ausente / `null` que define CambiosPaciente:
 * `undefined` es "no tocar", `null` es "borrar". Aplanarla aqui haria que una
 * peticion que solo corrige el nombre borrase el telefono del paciente.
 */
export interface ActualizarPacienteComando {
  readonly nombreCompleto?: string;
  readonly fechaNacimiento?: string;
  readonly telefonoContacto?: string | null;
}

/**
 * Rectificacion de datos personales (Habeas Data, Art. 130 CPE Bolivia).
 *
 * La puede pedir el personal de recepcion o el propio titular. Cualquier otro
 * recibe 404, no 403: ver la nota sobre IDOR en ObtenerPacienteUseCase.
 */
@Injectable()
export class ActualizarPacienteUseCase {
  constructor(
    @Inject(PACIENTE_REPOSITORY)
    private readonly pacientes: PacienteRepositoryPort,
    @Inject(RELOJ)
    private readonly reloj: RelojPort,
  ) {}

  async ejecutar(
    id: string,
    comando: ActualizarPacienteComando,
    solicitante: Solicitante,
  ): Promise<Paciente> {
    const ahora = this.reloj.ahora();
    const paciente = await this.pacientes.buscarPorId(id);

    if (paciente === null) {
      throw new PacienteNoEncontradoError();
    }
    if (!esPersonal(solicitante) && paciente.usuarioId !== solicitante.usuarioId) {
      throw new PacienteNoEncontradoError();
    }

    const cambios: CambiosPaciente = {
      nombreCompleto:
        comando.nombreCompleto === undefined
          ? undefined
          : NombreCompleto.crear(comando.nombreCompleto),
      fechaNacimiento:
        comando.fechaNacimiento === undefined
          ? undefined
          : FechaNacimiento.crear(comando.fechaNacimiento, ahora),
      // Tres casos, no dos: ausente deja el telefono como esta, null lo borra,
      // y una cadena construye el value object.
      telefonoContacto:
        comando.telefonoContacto === undefined
          ? undefined
          : comando.telefonoContacto === null
            ? null
            : TelefonoContacto.crear(comando.telefonoContacto),
    };

    // La entidad decide como se aplican los cambios; el caso de uso solo
    // traduce primitivos a value objects y persiste el resultado.
    return this.pacientes.actualizar(paciente.actualizarDatosPersonales(cambios));
  }
}
