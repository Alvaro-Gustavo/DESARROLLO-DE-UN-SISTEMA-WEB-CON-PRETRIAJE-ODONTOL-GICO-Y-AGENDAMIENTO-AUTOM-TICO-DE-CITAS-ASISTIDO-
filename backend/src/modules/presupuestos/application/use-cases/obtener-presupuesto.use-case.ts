import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { Presupuesto } from '../../domain/entities/presupuesto.entity';
import { PresupuestoNoEncontradoError } from '../../domain/errors/presupuestos.errors';
import {
  PRESUPUESTO_REPOSITORY,
  PresupuestoRepositoryPort,
} from '../../domain/ports/presupuesto.repository.port';
import { tieneAccesoComercial } from '../visibilidad';

/**
 * Consulta de un presupuesto concreto, con sus lineas y su total.
 *
 * El aislamiento aqui es MAS LAXO que en Fichas Clinicas, y la diferencia esta
 * razonada en visibilidad.ts: un presupuesto revela que se ofrecio tal
 * tratamiento a tal precio, no que se diagnostico. Todo el personal lo ve —
 * recepcion necesita cobrarlo, el odontologo consultarlo—, no solo su emisor.
 *
 * Un PACIENTE recibe 404 y NO 403. Aunque el presupuesto sea suyo, devolverle un
 * 403 confirmaria que ese identificador corresponde a un presupuesto real; para
 * quien no tiene acceso, "no existe" y "no puedes verlo" deben ser
 * indistinguibles (IDOR, ASVS V4.1.1).
 */
@Injectable()
export class ObtenerPresupuestoUseCase {
  constructor(
    @Inject(PRESUPUESTO_REPOSITORY)
    private readonly presupuestos: PresupuestoRepositoryPort,
  ) {}

  async ejecutar(
    id: string,
    solicitante: Solicitante,
  ): Promise<Presupuesto> {
    if (!tieneAccesoComercial(solicitante)) {
      throw new PresupuestoNoEncontradoError();
    }

    const presupuesto = await this.presupuestos.buscarPorId(id);

    if (presupuesto === null) {
      throw new PresupuestoNoEncontradoError();
    }

    return presupuesto;
  }
}
