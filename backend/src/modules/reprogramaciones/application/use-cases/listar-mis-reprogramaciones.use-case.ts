import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { SolicitudDeReprogramacion } from '../../domain/entities/solicitud-de-reprogramacion.entity';
import {
  SOLICITUD_REPROGRAMACION_REPOSITORY,
  SolicitudReprogramacionRepositoryPort,
} from '../../domain/ports/solicitud-reprogramacion.repository.port';
import { puedeSolicitarReprogramacion } from '../visibilidad';

/** Las del portal: suficientes para cubrir las citas vigentes y su historia. */
const LIMITE = 50;

/**
 * El paciente consulta sus solicitudes de cambio y como acabaron (RF-11).
 *
 * Hasta ahora el portal solo recordaba lo que acababa de enviar en esa pestana
 * y lo perdia al recargar. Con esto ve el estado real: PENDIENTE, APROBADA (y a
 * que cita nueva) o RECHAZADA con la explicacion de recepcion.
 *
 * SOLO QUIEN PUEDE SOLICITAR PUEDE LISTAR. Recepcion tiene la bandeja; para
 * cualquier otro rol la respuesta es una lista vacia, que no revela nada.
 */
@Injectable()
export class ListarMisReprogramacionesUseCase {
  constructor(
    @Inject(SOLICITUD_REPROGRAMACION_REPOSITORY)
    private readonly solicitudes: SolicitudReprogramacionRepositoryPort,
  ) {}

  async ejecutar(solicitante: Solicitante): Promise<SolicitudDeReprogramacion[]> {
    if (!puedeSolicitarReprogramacion(solicitante.rol)) {
      return [];
    }

    return this.solicitudes.listarDeResponsable(solicitante.usuarioId, LIMITE);
  }
}
