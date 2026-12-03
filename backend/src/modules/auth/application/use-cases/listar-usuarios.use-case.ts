import { Inject, Injectable } from '@nestjs/common';

import {
  PaginaDe,
  TAMANO_PAGINA_MAXIMO,
} from '../../../../shared/domain/pagina';
import { Usuario } from '../../domain/entities/usuario.entity';
import {
  ADMINISTRACION_USUARIOS_REPOSITORY,
  AdministracionUsuariosRepositoryPort,
  CriteriosListadoUsuarios,
} from '../../domain/ports/administracion-usuarios.repository.port';

/**
 * Listado paginado de cuentas para el panel de administracion.
 *
 * Restringido a SUPERADMIN en el controlador. El tamano se vuelve a acotar aqui
 * aunque el DTO ya lo haga, como en el resto de listados: el caso de uso tambien
 * puede invocarse sin pasar por HTTP (ASVS V13.2.2).
 */
@Injectable()
export class ListarUsuariosUseCase {
  constructor(
    @Inject(ADMINISTRACION_USUARIOS_REPOSITORY)
    private readonly usuarios: AdministracionUsuariosRepositoryPort,
  ) {}

  async ejecutar(
    criterios: CriteriosListadoUsuarios,
  ): Promise<PaginaDe<Usuario>> {
    const texto = criterios.texto?.trim();

    return this.usuarios.listar({
      ...criterios,
      pagina: Math.max(1, Math.trunc(criterios.pagina)),
      tamanoPagina: Math.min(
        Math.max(1, Math.trunc(criterios.tamanoPagina)),
        TAMANO_PAGINA_MAXIMO,
      ),
      // Un texto vacio no es un filtro: se omite en vez de buscar "contiene ''".
      texto: texto === undefined || texto.length === 0 ? undefined : texto,
    });
  }
}
