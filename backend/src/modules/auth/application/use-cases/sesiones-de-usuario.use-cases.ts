import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import {
  AUDITORIA_PORT,
  AccionAuditada,
  AuditoriaPort,
} from '../../../../shared/domain/ports/auditoria.port';
import { SesionNoEncontradaError } from '../../domain/errors/auth.errors';
import {
  MotivoCierreSesion,
  ResumenDeSesion,
  SESION_REPOSITORY,
  SesionRepositoryPort,
} from '../../domain/ports/sesion.repository.port';

/** Cuantas sesiones muestra la ficha de un usuario: las mas recientes. */
const LIMITE_DE_SESIONES = 50;

/**
 * Seguimiento de sesiones para el SUPERADMIN: desde donde y cuando entro cada
 * cuenta, por que via, con o sin segundo factor, y si sigue abierta.
 *
 * El rol lo exige el controlador (`@Roles(SUPERADMIN)`); aqui no se repite
 * porque no hay una segunda capa que aplicar: no existe «sesion propia» que un
 * usuario normal pudiera listar por esta ruta.
 */
@Injectable()
export class ListarSesionesDeUsuarioUseCase {
  constructor(
    @Inject(SESION_REPOSITORY)
    private readonly sesiones: SesionRepositoryPort,
  ) {}

  ejecutar(usuarioId: string): Promise<ResumenDeSesion[]> {
    return this.sesiones.listarDelUsuario(usuarioId, LIMITE_DE_SESIONES);
  }
}

export interface RevocarSesionComando {
  readonly usuarioId: string;
  readonly sesionId: string;
  /** El SUPERADMIN que la cierra: va a la auditoria como actor. */
  readonly revocadaPor: string;
}

/**
 * Cierre remoto de una sesion: revoca sus refresh tokens en la misma
 * transaccion, asi que esa sesion ya no se puede renovar.
 *
 * LIMITE CONOCIDO: el access token en curso sigue valido hasta que caduca (15
 * minutos como mucho). Es el precio de un JWT sin consulta a la base en cada
 * peticion; cerrarlo al instante exigiria una lista de revocados consultada en
 * cada llamada.
 */
@Injectable()
export class RevocarSesionUseCase {
  constructor(
    @Inject(SESION_REPOSITORY)
    private readonly sesiones: SesionRepositoryPort,
    @Inject(AUDITORIA_PORT)
    private readonly auditoria: AuditoriaPort,
  ) {}

  async ejecutar(comando: RevocarSesionComando): Promise<void> {
    const cerrada = await this.sesiones.cerrar(
      comando.usuarioId,
      comando.sesionId,
      MotivoCierreSesion.REVOCADA_POR_ADMIN,
    );

    // No existe, es de otra cuenta o ya estaba cerrada: para quien pulsa el
    // boton las tres significan «no hay nada que cerrar ahi».
    if (!cerrada) {
      throw new SesionNoEncontradaError();
    }

    this.auditoria.registrar({
      accion: AccionAuditada.SESION_REVOCADA,
      traceId: randomUUID(),
      usuarioId: comando.revocadaPor,
      recursoAfectado: `sesiones/${comando.sesionId}`,
      metadata: {
        motivo: MotivoCierreSesion.REVOCADA_POR_ADMIN,
        titular: comando.usuarioId,
      },
    });
  }
}
