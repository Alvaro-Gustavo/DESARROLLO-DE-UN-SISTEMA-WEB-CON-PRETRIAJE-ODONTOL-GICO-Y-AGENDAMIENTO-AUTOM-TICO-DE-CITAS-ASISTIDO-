import { Inject, Injectable } from '@nestjs/common';

import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { ExcepcionNoEncontradaError } from '../../domain/errors/horarios.errors';
import {
  HORARIO_REPOSITORY,
  HorarioRepositoryPort,
} from '../../domain/ports/horario.repository.port';
import { exigirPuedeGestionarExcepciones } from '../autorizacion-de-jornada';

/**
 * Retira una excepcion de calendario.
 *
 * Borrado FISICO, y el porque esta en `HorarioRepositoryPort.eliminarExcepcion`:
 * nada apunta a una excepcion con `ON DELETE RESTRICT`, porque es configuracion
 * vigente y no un hecho registrado. Retirar un cierre puesto por error debe
 * devolver la agenda a su estado anterior, no dejar una fila inactiva que
 * complique la consulta de disponibilidad.
 *
 * SE CARGA LA EXCEPCION ANTES DE AUTORIZAR, y ese orden es obligado: el permiso
 * depende de a QUE doctor pertenece, y eso solo se sabe leyendola. Es el caso
 * que `Solicitante` describe como imposible de resolver en un guard
 * (ASVS V4.1.3).
 */
@Injectable()
export class EliminarExcepcionUseCase {
  constructor(
    @Inject(HORARIO_REPOSITORY)
    private readonly horarios: HorarioRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
  ) {}

  /**
   * @param id excepcion a retirar.
   * @param solicitante quien pide la operacion.
   * @throws ExcepcionNoEncontradaError si no existe.
   * @throws JornadaAjenaNoModificableError si un odontologo intenta retirar la
   *   excepcion de un colega.
   */
  async ejecutar(id: string, solicitante: Solicitante): Promise<void> {
    const excepcion = await this.horarios.buscarExcepcionPorId(id);

    if (excepcion === null) {
      throw new ExcepcionNoEncontradaError();
    }

    await exigirPuedeGestionarExcepciones(
      excepcion.doctorId,
      solicitante,
      this.perfiles,
    );

    await this.horarios.eliminarExcepcion(id);
  }
}
