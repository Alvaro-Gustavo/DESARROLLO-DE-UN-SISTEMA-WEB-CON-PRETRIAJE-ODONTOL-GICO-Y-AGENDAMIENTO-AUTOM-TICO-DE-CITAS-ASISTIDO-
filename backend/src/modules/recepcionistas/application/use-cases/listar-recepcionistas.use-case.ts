import { Inject, Injectable } from '@nestjs/common';

import {
  PaginaDe,
  TAMANO_PAGINA_MAXIMO,
} from '../../../../shared/domain/pagina';
import { Recepcionista } from '../../domain/entities/recepcionista.entity';
import {
  RECEPCIONISTA_REPOSITORY,
  RecepcionistaRepositoryPort,
} from '../../domain/ports/recepcionista.repository.port';

export interface ListarRecepcionistasComando {
  readonly pagina: number;
  readonly tamanoPagina: number;
}

/**
 * Listado paginado del personal de recepcion.
 *
 * Sin filtro de texto: el modelo no guarda ningun dato por el que buscar. El
 * nombre vive en el Usuario, y cruzarlo aqui convertiria este caso de uso en
 * una proyeccion de lectura sobre dos agregados, que es otra cosa.
 *
 * Restringido por RolesGuard en el endpoint a SUPERADMIN y RECEPCIONISTA. Ver
 * `visibilidad.ts` para por que ODONTOLOGO queda fuera.
 */
@Injectable()
export class ListarRecepcionistasUseCase {
  constructor(
    @Inject(RECEPCIONISTA_REPOSITORY)
    private readonly recepcionistas: RecepcionistaRepositoryPort,
  ) {}

  async ejecutar(
    comando: ListarRecepcionistasComando,
  ): Promise<PaginaDe<Recepcionista>> {
    // El DTO ya acota el tamano en el borde HTTP. Se vuelve a acotar aqui
    // porque este caso de uso tambien se invoca desde codigo que no pasa por un
    // DTO —un job, un export— y sin techo un tamano enorme obliga a
    // materializar la tabla entera en memoria (ASVS V13.2.2).
    const tamanoPagina = Math.min(
      Math.max(1, Math.trunc(comando.tamanoPagina)),
      TAMANO_PAGINA_MAXIMO,
    );

    return this.recepcionistas.listar({
      pagina: Math.max(1, Math.trunc(comando.pagina)),
      tamanoPagina,
    });
  }
}
