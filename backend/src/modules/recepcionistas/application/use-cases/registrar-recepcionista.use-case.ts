import { Inject, Injectable } from '@nestjs/common';

import { Recepcionista } from '../../domain/entities/recepcionista.entity';
import {
  RECEPCIONISTA_REPOSITORY,
  RecepcionistaRepositoryPort,
} from '../../domain/ports/recepcionista.repository.port';

export interface RegistrarRecepcionistaComando {
  readonly usuarioId: string;
}

/**
 * Alta del perfil de un recepcionista.
 *
 * Reservado a SUPERADMIN, igual que el alta de doctores: asignar un perfil de
 * personal es un acto administrativo. La comprobacion de rol la hace RolesGuard
 * en el endpoint, porque aqui no hay recurso que cargar para decidir.
 *
 * No comprueba de antemano si la cuenta ya tiene perfil. Entre ese SELECT y el
 * INSERT cabe otra peticion, asi que la unica garantia real es el UNIQUE de
 * `usuario_id`; el adaptador traduce ese choque a RecepcionistaYaExisteError.
 * Una comprobacion previa solo anadiria una consulta y la ilusion de haber
 * cerrado la carrera.
 *
 * NO verifica que la cuenta tenga rol RECEPCIONISTA. Es deliberado: el rol y el
 * perfil son cosas distintas —ver la nota de la entidad— y acoplarlos aqui
 * impediria el orden natural de alta, en el que el administrador crea el perfil
 * y ajusta el rol en operaciones separadas. Quien deba impedir el acceso es
 * RolesGuard leyendo `usuarios.rol`, no esta tabla.
 */
@Injectable()
export class RegistrarRecepcionistaUseCase {
  constructor(
    @Inject(RECEPCIONISTA_REPOSITORY)
    private readonly recepcionistas: RecepcionistaRepositoryPort,
  ) {}

  async ejecutar(
    comando: RegistrarRecepcionistaComando,
  ): Promise<Recepcionista> {
    return this.recepcionistas.crear({ usuarioId: comando.usuarioId });
  }
}
