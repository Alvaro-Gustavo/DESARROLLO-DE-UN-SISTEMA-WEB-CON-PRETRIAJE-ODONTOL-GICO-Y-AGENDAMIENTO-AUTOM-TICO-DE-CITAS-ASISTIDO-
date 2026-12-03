import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { TipoTratamiento } from '../../domain/entities/tipo-tratamiento.entity';
import { TipoTratamientoNoEncontradoError } from '../../domain/errors/tipos-tratamiento.errors';
import {
  TIPO_TRATAMIENTO_REPOSITORY,
  TipoTratamientoRepositoryPort,
} from '../../domain/ports/tipo-tratamiento.repository.port';
import { puedeLeerCatalogo } from '../visibilidad';

/**
 * Consulta de un tratamiento concreto del catalogo.
 *
 * Mismo criterio de lectura que el listado: abierto a todo el personal, sin
 * acotar por doctor. Quien agenda necesita poder resolver un
 * `tipoTratamientoId` que le llego desde otra pantalla sin saber de antemano de
 * que odontologo es.
 *
 * EL MISMO ERROR PARA "NO EXISTE" Y PARA "NO TIENES ACCESO". Un rol sin acceso
 * no debe poder distinguir un id valido de uno inventado probando peticiones.
 */
@Injectable()
export class ObtenerTipoTratamientoUseCase {
  constructor(
    @Inject(TIPO_TRATAMIENTO_REPOSITORY)
    private readonly tipos: TipoTratamientoRepositoryPort,
  ) {}

  async ejecutar(
    id: string,
    solicitante: Solicitante,
  ): Promise<TipoTratamiento> {
    if (!puedeLeerCatalogo(solicitante)) {
      throw new TipoTratamientoNoEncontradoError();
    }

    const tipo = await this.tipos.buscarPorId(id);

    if (tipo === null) {
      throw new TipoTratamientoNoEncontradoError();
    }

    return tipo;
  }
}
