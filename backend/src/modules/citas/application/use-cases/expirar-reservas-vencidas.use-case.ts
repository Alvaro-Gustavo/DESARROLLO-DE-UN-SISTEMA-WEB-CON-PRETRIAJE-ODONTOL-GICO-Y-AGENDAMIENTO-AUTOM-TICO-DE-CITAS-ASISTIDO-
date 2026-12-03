import { Inject, Injectable, Logger } from '@nestjs/common';

import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';
import {
  CITA_REPOSITORY,
  CitaRepositoryPort,
} from '../../domain/ports/cita.repository.port';

/**
 * Libera las franjas de las reservas que vencieron sin pago (RN-05).
 *
 * ES LA PIEZA QUE FALTABA PARA QUE RN-05 SEA CIERTA. La regla dice que una
 * reserva sin confirmar «expira sola y su franja vuelve a ofertarse», y hasta
 * ahora el sistema tenia las dos mitades sueltas: el estado EXPIRADA existia en el
 * enum, el predicado del EXCLUDE ya lo excluia y la rejilla de disponibilidad ya
 * ofertaba de nuevo la franja de una cita expirada —verificado contra el motor en
 * la fase 3—. Lo que no existia era nada que TRANSITARA a ese estado, asi que
 * `RESERVADA` era un estado terminal de hecho y el hueco quedaba bloqueado para
 * siempre.
 *
 * NO RECIBE SOLICITANTE, y es la unica operacion de escritura del modulo que no lo
 * hace. No es un descuido ni una via sin autorizar: no la invoca ninguna peticion
 * HTTP. La dispara el planificador, que no actua en nombre de nadie, y por eso no
 * hay identidad que comprobar. Si algun dia se expusiera por HTTP —para forzar un
 * barrido desde operaciones— ese endpoint tendria que exigir SUPERADMIN, y la
 * comprobacion iria en el controlador, no aqui.
 *
 * DEVUELVE EL NUMERO DE FILAS, en vez de no devolver nada. Es lo que permite al
 * planificador registrar una linea solo cuando hubo trabajo, y lo que permite a una
 * prueba afirmar algo mas fuerte que «no lanzo excepcion».
 */
@Injectable()
export class ExpirarReservasVencidasUseCase {
  private readonly logger = new Logger(ExpirarReservasVencidasUseCase.name);

  constructor(
    @Inject(CITA_REPOSITORY)
    private readonly citas: CitaRepositoryPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  async ejecutar(): Promise<number> {
    const ahora = this.reloj.ahora();
    const expiradas = await this.citas.expirarReservasVencidas(ahora);

    /*
      SOLO SE REGISTRA CUANDO HUBO TRABAJO.

      El barrido corre cada pocos minutos y la mayoria de las veces no encuentra
      nada. Una linea por pasada vacia ahogaria el log del servidor y, con el,
      haria inutil el `traceId` que la auditoria usa para localizar un incidente.
      Cuando SI expira algo, la linea importa: es la prueba de que un hueco se
      libero sin que nadie lo pidiera.
    */
    if (expiradas > 0) {
      this.logger.log(
        `Barrido de reservas: ${expiradas} ${expiradas === 1 ? 'reserva' : 'reservas'} expirada(s) y su franja liberada`,
      );
    }

    return expiradas;
  }
}
