import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import {
  AccionAuditada,
  AUDITORIA_PORT,
  type AuditoriaPort,
} from '../../../../shared/domain/ports/auditoria.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { RecepcionistaNoEncontradoError } from '../../domain/errors/recepcionistas.errors';
import {
  RECEPCIONISTA_REPOSITORY,
  RecepcionistaRepositoryPort,
} from '../../domain/ports/recepcionista.repository.port';

/**
 * Revocacion del perfil de recepcionista.
 *
 * ES LA UNICA OPERACION DE BORRADO DEL SISTEMA, y su justificacion se verifico
 * contra el esquema antes de escribirla. En Pacientes y Doctores el borrado
 * esta prohibido por dos motivos concretos: sus tablas son referenciadas por
 * citas, fichas_clinicas y presupuestos, y borrar al profesional que firmo una
 * ficha destruye la cadena de responsabilidad que el sistema existe para
 * sostener.
 *
 * Ninguno de los dos aplica aqui. La unica referencia a `recepcionistas` en
 * todo el esquema es la relacion inversa de `Usuario`: ninguna tabla clinica
 * apunta a ella, y el perfil no documenta ningun acto medico. Solo registra que
 * una cuenta ejerce en recepcion desde una fecha.
 *
 * Reservado a SUPERADMIN por RolesGuard. Un recepcionista NO puede revocarse a
 * si mismo: perder el perfil no es una accion que deba poder ejecutar sobre su
 * propia cuenta sin pasar por administracion.
 *
 * Se registra en `auditoria_logs` y ademas en el log del servidor. El borrado es
 * la operacion menos reversible del modulo y no deja rastro en la propia tabla:
 * la fila de auditoria es el unico sitio donde queda constancia de que existio.
 */
@Injectable()
export class EliminarRecepcionistaUseCase {
  private readonly logger = new Logger(EliminarRecepcionistaUseCase.name);

  constructor(
    @Inject(RECEPCIONISTA_REPOSITORY)
    private readonly recepcionistas: RecepcionistaRepositoryPort,
    @Inject(AUDITORIA_PORT) private readonly auditoria: AuditoriaPort,
  ) {}

  async ejecutar(id: string, solicitante: Solicitante): Promise<void> {
    const recepcionista = await this.recepcionistas.buscarPorId(id);

    if (recepcionista === null) {
      throw new RecepcionistaNoEncontradoError();
    }

    await this.recepcionistas.eliminar(id);

    /*
      La auditoria va DESPUES del borrado confirmado, no antes: lo que se audita
      es un hecho consumado. Si `eliminar` lanza, esta linea no se alcanza y no
      queda una fila afirmando un borrado que nunca ocurrio — y como la tabla es
      append-only, esa fila falsa no se podria retirar despues.

      POR QUE UNA LLAMADA EXPLICITA Y NO UN INTERCEPTOR GENERICO DE `DELETE`.
      Un interceptor por metodo HTTP ve el verbo y la ruta, pero no el dominio:
      no sabe que se borro un PERFIL y no la cuenta, ni distingue un DELETE que
      el caso de uso aborto de uno que se consumo. Aqui esa distincion es
      precisamente el contenido del registro.

      `traceId` se genera aqui porque no hay excepcion y por tanto no hay filtro
      que lo produzca. La columna es NOT NULL: sin este identificador la fila no
      entra. Se emite tambien al log de consola para poder cruzar ambos rastros.
    */
    const traceId = randomUUID();

    this.auditoria.registrar({
      accion: AccionAuditada.RECEPCIONISTA_ELIMINADO,
      traceId,
      usuarioId: solicitante.usuarioId,
      recursoAfectado: `recepcionistas/${id}`,
      // Solo identificadores y el rol de quien lo pidio. Ni nombre, ni email, ni
      // telefono: el COMMENT de la tabla prohibe datos personales y la fila no
      // se puede borrar despues si se cuela uno.
      metadata: {
        usuarioDelPerfil: recepcionista.usuarioId,
        rolSolicitante: solicitante.rol,
      },
    });

    // Solo identificadores, sin datos personales: este log puede acabar en un
    // agregador que no es privado.
    this.logger.log(
      `[${traceId}] Perfil de recepcionista ${id} revocado por el usuario ${solicitante.usuarioId}`,
    );
  }
}
