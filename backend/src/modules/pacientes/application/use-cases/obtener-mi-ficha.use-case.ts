import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { Paciente } from '../../domain/entities/paciente.entity';
import { PacienteNoEncontradoError } from '../../domain/errors/pacientes.errors';
import {
  PACIENTE_REPOSITORY,
  PacienteRepositoryPort,
} from '../../domain/ports/paciente.repository.port';

/**
 * "Mis datos" para el titular de la ficha (Habeas Data, Art. 130 CPE Bolivia).
 *
 * Existe como caso de uso aparte porque resuelve una pregunta distinta: el
 * paciente llega identificado por su usuarioId del token y NO conoce el id de
 * su propia ficha. Obligarle a conocerlo significaria exponerlo antes en algun
 * sitio, o dejarle probar ids hasta acertar.
 *
 * No admite parametros: la ficha que devuelve es siempre la del solicitante.
 * Eso lo hace inmune por construccion a pedir la de otro.
 */
@Injectable()
export class ObtenerMiFichaUseCase {
  constructor(
    @Inject(PACIENTE_REPOSITORY)
    private readonly pacientes: PacienteRepositoryPort,
  ) {}

  async ejecutar(solicitante: Solicitante): Promise<Paciente> {
    const paciente = await this.pacientes.buscarPorUsuarioId(
      solicitante.usuarioId,
    );

    // Una cuenta del personal no tiene ficha de paciente, y tampoco la tiene un
    // PACIENTE recien creado al que recepcion aun no ha dado de alta. En ambos
    // casos la respuesta correcta es la misma: no hay ficha que devolver.
    if (paciente === null) {
      throw new PacienteNoEncontradoError();
    }

    return paciente;
  }
}
