import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { Recepcionista } from '../../domain/entities/recepcionista.entity';
import { RecepcionistaNoEncontradoError } from '../../domain/errors/recepcionistas.errors';
import {
  RECEPCIONISTA_REPOSITORY,
  RecepcionistaRepositoryPort,
} from '../../domain/ports/recepcionista.repository.port';

/**
 * "Mi perfil" para el recepcionista titular.
 *
 * Existe como caso de uso aparte, igual que en Pacientes y Doctores, porque
 * resuelve una pregunta distinta: el titular llega identificado por su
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
    @Inject(RECEPCIONISTA_REPOSITORY)
    private readonly recepcionistas: RecepcionistaRepositoryPort,
  ) {}

  async ejecutar(solicitante: Solicitante): Promise<Recepcionista> {
    const recepcionista = await this.recepcionistas.buscarPorUsuarioId(
      solicitante.usuarioId,
    );

    // Una cuenta con rol RECEPCIONISTA a la que el administrador aun no ha dado
    // de alta el perfil cae aqui, igual que un doctor o un paciente. Es
    // precisamente la distincion entre rol y perfil que documenta la entidad: el
    // sistema responde "no hay perfil", no "no eres recepcionista".
    if (recepcionista === null) {
      throw new RecepcionistaNoEncontradoError();
    }

    return recepcionista;
  }
}
