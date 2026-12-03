import { Inject, Injectable } from '@nestjs/common';

import { PaginaDe, TAMANO_PAGINA_MAXIMO } from '../../../../shared/domain/pagina';
import { Paciente } from '../../domain/entities/paciente.entity';
import {
  PACIENTE_REPOSITORY,
  PacienteRepositoryPort,
} from '../../domain/ports/paciente.repository.port';

export interface ListarPacientesComando {
  readonly texto?: string;
  readonly pagina: number;
  readonly tamanoPagina: number;
}

/**
 * Listado paginado del padron de pacientes.
 *
 * Restringido al personal por RolesGuard en el endpoint: aqui no hay recurso
 * individual que cotejar, y un paciente no tiene por que recorrer el padron.
 * Esa decision es de rol puro, asi que no se duplica en el caso de uso.
 */
@Injectable()
export class ListarPacientesUseCase {
  constructor(
    @Inject(PACIENTE_REPOSITORY)
    private readonly pacientes: PacienteRepositoryPort,
  ) {}

  async ejecutar(comando: ListarPacientesComando): Promise<PaginaDe<Paciente>> {
    // El DTO ya acota el tamano en el borde HTTP. Se vuelve a acotar aqui
    // porque este caso de uso tambien se invoca desde codigo que no pasa por un
    // DTO —un job, un export— y sin techo un tamano enorme obliga a
    // materializar el padron entero en memoria (ASVS V13.2.2).
    const tamanoPagina = Math.min(
      Math.max(1, Math.trunc(comando.tamanoPagina)),
      TAMANO_PAGINA_MAXIMO,
    );

    const texto = comando.texto?.trim();

    return this.pacientes.listar({
      // Una cadena vacia no es un filtro: se normaliza a ausente para que el
      // adaptador no acabe generando un ILIKE '%%' inutil.
      texto: texto === undefined || texto.length === 0 ? undefined : texto,
      pagina: Math.max(1, Math.trunc(comando.pagina)),
      tamanoPagina,
    });
  }
}
