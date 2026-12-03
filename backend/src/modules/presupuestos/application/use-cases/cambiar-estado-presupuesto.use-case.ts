import { Inject, Injectable } from '@nestjs/common';

import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { Presupuesto } from '../../domain/entities/presupuesto.entity';
import {
  EnvioAjenoNoPermitidoError,
  PresupuestoNoEncontradoError,
  TransicionDePresupuestoInvalidaError,
} from '../../domain/errors/presupuestos.errors';
import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import {
  PRESUPUESTO_REPOSITORY,
  PresupuestoRepositoryPort,
} from '../../domain/ports/presupuesto.repository.port';
import { EstadoPresupuesto } from '../../domain/value-objects/estado-presupuesto.vo';
import { resolverDoctorIdObligatorio } from '../resolver-doctor';
import {
  puedeEmitir,
  puedeRegistrarRespuesta,
  tieneAccesoComercial,
} from '../visibilidad';

export interface CambiarEstadoComando {
  readonly estado: EstadoPresupuesto;
}

/**
 * Avance por la maquina de estados del presupuesto.
 *
 * UN SOLO ENDPOINT PARA LAS TRES TRANSICIONES, igual que en Citas: la regla que
 * decide que es legal depende del par (origen, destino), y esa tabla vive entera
 * en el dominio. Rutas separadas por accion repartirian la misma maquina.
 *
 * PERO LA AUTORIZACION NO ES LA MISMA PARA TODAS, y esa es la particularidad del
 * modulo:
 *
 *   ENVIADO              -> solo el ODONTOLOGO QUE LO EMITIO.
 *   ACEPTADO / RECHAZADO -> RECEPCIONISTA o SUPERADMIN, nunca el emisor.
 *
 * La separacion es un control interno clasico: quien fija el precio no deberia
 * ser tambien quien declara que el paciente lo acepto. Ademas refleja como
 * ocurre —la aceptacion pasa en mostrador, no en el sillon—.
 *
 * El RELOJ entra aqui porque dos reglas dependen de la hora: fijar la vigencia
 * al enviar, y rechazar la aceptacion de un presupuesto caducado. El dominio
 * recibe el tiempo como dependencia explicita en vez de llamar a `new Date()`,
 * que es lo que permite probar el vencimiento sin esperar treinta dias.
 */
@Injectable()
export class CambiarEstadoPresupuestoUseCase {
  constructor(
    @Inject(PRESUPUESTO_REPOSITORY)
    private readonly presupuestos: PresupuestoRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
    @Inject(RELOJ)
    private readonly reloj: RelojPort,
  ) {}

  async ejecutar(
    id: string,
    comando: CambiarEstadoComando,
    solicitante: Solicitante,
  ): Promise<Presupuesto> {
    if (!tieneAccesoComercial(solicitante)) {
      throw new PresupuestoNoEncontradoError();
    }

    const presupuesto = await this.presupuestos.buscarPorId(id);

    if (presupuesto === null) {
      throw new PresupuestoNoEncontradoError();
    }

    await this.exigirAutorizacionPara(comando.estado, presupuesto, solicitante);

    // El dominio decide si la transicion es legal y si la vigencia lo permite.
    // Lanza TransicionDePresupuestoInvalidaError o PresupuestoVencidoError,
    // errores distintos a proposito: en uno el cliente corrige la peticion, en
    // el otro pide un presupuesto nuevo.
    const actualizado = presupuesto.cambiarEstado(
      comando.estado,
      this.reloj.ahora(),
    );

    if (actualizado === presupuesto) {
      // cambiarEstado devuelve la misma instancia cuando el estado no cambia.
      // Escribir seria un UPDATE sin efecto que ademas tocaria `fecha_vencimiento`.
      return presupuesto;
    }

    return this.presupuestos.actualizarEstado(actualizado);
  }

  /**
   * Quien puede pedir ESTA transicion sobre ESTE presupuesto.
   *
   * Se resuelve antes de tocar la maquina de estados para que un rol sin
   * permiso reciba siempre el mismo error, sin poder deducir del mensaje en que
   * estado se encuentra el presupuesto.
   */
  private async exigirAutorizacionPara(
    destino: EstadoPresupuesto,
    presupuesto: Presupuesto,
    solicitante: Solicitante,
  ): Promise<void> {
    if (destino === EstadoPresupuesto.ENVIADO) {
      if (!puedeEmitir(solicitante)) {
        throw new EnvioAjenoNoPermitidoError();
      }

      const doctorId = await resolverDoctorIdObligatorio(
        this.perfiles,
        solicitante.usuarioId,
      );

      // 403 y no 404: el solicitante ya pudo LEER este presupuesto —son
      // visibles para todo el personal—, asi que ocultar su existencia no
      // protegeria nada y un 404 le haria creer que desaparecio.
      if (!presupuesto.esDelDoctor(doctorId)) {
        throw new EnvioAjenoNoPermitidoError();
      }

      return;
    }

    if (
      destino === EstadoPresupuesto.ACEPTADO ||
      destino === EstadoPresupuesto.RECHAZADO
    ) {
      if (!puedeRegistrarRespuesta(solicitante)) {
        throw new EnvioAjenoNoPermitidoError();
      }

      return;
    }

    // Queda BORRADOR y VENCIDO. Ninguno es un destino legal de la maquina de
    // estados: un presupuesto no vuelve a borrador, y VENCIDO se deriva del
    // reloj en vez de escribirse. Se rechaza aqui con el mismo error que
    // produciria el dominio, para no depender del orden de las comprobaciones.
    throw new TransicionDePresupuestoInvalidaError(presupuesto.estado, destino);
  }
}
