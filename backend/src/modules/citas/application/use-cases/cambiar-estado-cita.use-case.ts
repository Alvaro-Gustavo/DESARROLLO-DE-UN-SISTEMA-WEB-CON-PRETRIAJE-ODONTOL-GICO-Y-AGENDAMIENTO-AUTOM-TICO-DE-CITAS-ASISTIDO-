import { Inject, Injectable } from '@nestjs/common';

import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import {
  NOTIFICADOR_PORT,
  NotificadorPort,
  TipoDeAviso,
} from '../../../../shared/domain/ports/notificador.port';
import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { Solicitante, esPersonal } from '../../../../shared/domain/solicitante';
import { Cita } from '../../domain/entities/cita.entity';
import {
  AgendarReservaSinPagoError,
  CitaNoEncontradaError,
} from '../../domain/errors/citas.errors';
import {
  CITA_REPOSITORY,
  CitaRepositoryPort,
} from '../../domain/ports/cita.repository.port';
import { EstadoCita } from '../../domain/value-objects/estado-cita.vo';
import { alcanzaLaCita } from '../agenda-propia';

/**
 * El aviso que dispara cada estado nuevo: al paciente y a recepcion (ver
 * `redactarAvisos`). AGENDADA no esta: a ese estado solo se llega pagando, y
 * su aviso es PAGO_CONFIRMADO.
 */
const AVISO_POR_ESTADO: Partial<Record<EstadoCita, TipoDeAviso>> = {
  [EstadoCita.CONFIRMADA]: TipoDeAviso.CITA_CONFIRMADA,
  [EstadoCita.CANCELADA]: TipoDeAviso.CITA_CANCELADA,
  [EstadoCita.CHECKIN]: TipoDeAviso.LLEGADA_REGISTRADA,
  [EstadoCita.EN_ATENCION]: TipoDeAviso.ATENCION_INICIADA,
  [EstadoCita.COMPLETADA]: TipoDeAviso.ATENCION_COMPLETADA,
  [EstadoCita.NO_ASISTIO]: TipoDeAviso.NO_ASISTIO,
};

export interface CambiarEstadoCitaComando {
  readonly estado: string;
}

/**
 * Avance de la cita por su maquina de estados, cancelacion incluida.
 *
 * Un solo caso de uso para todas las transiciones en vez de uno por estado. La
 * regla que decide que es legal no depende de cual sea el destino, sino del par
 * (origen, destino), y esa tabla vive entera en `estado-cita.vo.ts`. Partirlo
 * en `confirmar`, `cancelar`, `completar`... repartiria la misma maquina de
 * estados por cinco archivos y garantizaria que tarde o temprano diverjan.
 *
 * Cancelar es la transicion con efecto colateral mas importante: es el unico
 * estado que el EXCLUDE parcial reconoce para LIBERAR la franja del doctor
 * (`WHERE estado <> 'CANCELADA'`). Tras cancelar, ese hueco vuelve a ser
 * agendable; tras COMPLETADA o NO_ASISTIO, no.
 */
@Injectable()
export class CambiarEstadoCitaUseCase {
  constructor(
    @Inject(CITA_REPOSITORY)
    private readonly citas: CitaRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfilesDeDoctor: PerfilDoctorPort,
    @Inject(NOTIFICADOR_PORT)
    private readonly notificador: NotificadorPort,
  ) {}

  async ejecutar(
    id: string,
    comando: CambiarEstadoCitaComando,
    solicitante: Solicitante,
  ): Promise<Cita> {
    const nuevoEstado = this.parsearEstado(comando.estado);
    const cita = await this.citas.buscarPorId(id);

    if (cita === null) {
      throw new CitaNoEncontradaError();
    }

    // 404 y no 403, igual que en la consulta: quien no es personal no debe
    // poder distinguir una cita inexistente de una que no le corresponde.
    if (!esPersonal(solicitante)) {
      throw new CitaNoEncontradaError();
    }

    // Un odontologo avanza SUS citas. Si no puede leer la de un colega, menos
    // aun cancelarsela. Ver `agenda-propia.ts`.
    if (
      !(await alcanzaLaCita(this.perfilesDeDoctor, solicitante, cita.doctorId))
    ) {
      throw new CitaNoEncontradaError();
    }

    // La entidad decide si la transicion es legal y lanza
    // TransicionDeEstadoInvalidaError si no lo es. Si el estado pedido coincide
    // con el actual devuelve la misma instancia, de modo que la operacion es
    // idempotente y reintentarla no falla.
    // La maquina de estados admite este salto porque es el que da la
    // confirmacion de pago. Por aqui no: agendaria sin asiento en el ledger.
    if (
      cita.estado === EstadoCita.RESERVADA &&
      nuevoEstado === EstadoCita.AGENDADA
    ) {
      throw new AgendarReservaSinPagoError();
    }

    const actualizada = cita.cambiarEstado(nuevoEstado);

    if (actualizada === cita) {
      return cita;
    }

    const guardada = await this.citas.actualizarEstado(actualizada);

    // Despues de escribir y sin lanzar nunca: el aviso es consecuencia del
    // cambio, no parte de el (ver `NotificadorPort`).
    const tipo = AVISO_POR_ESTADO[nuevoEstado];
    if (tipo !== undefined) {
      await this.notificador.encolar({
        tipo,
        citaId: guardada.id,
        actorRol: solicitante.rol,
      });
    }

    return guardada;
  }

  private parsearEstado(valor: string): EstadoCita {
    const normalizado = String(valor).trim().toUpperCase();

    if (!Object.values(EstadoCita).includes(normalizado as EstadoCita)) {
      throw new ValorInvalidoError(
        `Estado de cita desconocido. Valores validos: ${Object.values(EstadoCita).join(', ')}`,
      );
    }

    return normalizado as EstadoCita;
  }
}
