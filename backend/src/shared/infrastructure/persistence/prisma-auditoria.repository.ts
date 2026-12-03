import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import type {
  AuditoriaPort,
  EventoAuditable,
} from '../../domain/ports/auditoria.port';
import { PrismaService } from '../prisma/prisma.service';

/** Limites de `auditoria_logs` en el DDL. Exceder cualquiera aborta el INSERT. */
const MAX_ACCION = 100;
const MAX_RECURSO = 150;

/**
 * Adaptador de auditoria sobre PostgreSQL.
 *
 * ESCRITURA DESACOPLADA DEL CICLO HTTP
 *
 * `registrar` lanza la insercion y devuelve inmediatamente. La promesa no se
 * pierde: se guarda en `enVuelo` para poder esperarla en el apagado y en las
 * pruebas. Sin ese registro, una promesa rechazada acabaria en
 * `unhandledRejection`, que en Node mata el proceso — auditar un error tumbaria
 * el servidor, que es exactamente lo contrario de lo que se busca.
 *
 * FALLO DE ESCRITURA: SE DEGRADA, NO SE PROPAGA
 *
 * Si el INSERT falla, el evento se vuelca al log de consola con nivel `error` y
 * marcado como respaldo. Se pierde la consultabilidad —no hay fila que cruzar
 * por `idx_auditoria_trace_id`— pero no se pierde el hecho. Es la unica
 * degradacion aceptable: la alternativa, propagar, convertiria cualquier
 * indisponibilidad de la tabla de auditoria en una caida del sistema entero.
 */
@Injectable()
export class PrismaAuditoriaRepository implements AuditoriaPort, OnModuleDestroy {
  private readonly logger = new Logger(PrismaAuditoriaRepository.name);
  private readonly enVuelo = new Set<Promise<void>>();

  constructor(private readonly prisma: PrismaService) {}

  registrar(evento: EventoAuditable): void {
    const escritura = this.persistir(evento).finally(() => {
      this.enVuelo.delete(escritura);
    });

    this.enVuelo.add(escritura);
  }

  async vaciarPendientes(): Promise<void> {
    // Se relee el conjunto en cada vuelta: una escritura puede encolar otra, y
    // un unico `Promise.all` sobre la foto inicial las dejaria fuera.
    while (this.enVuelo.size > 0) {
      await Promise.all([...this.enVuelo]);
    }
  }

  /** Nest lo invoca al cerrar. Sin esto se pierden los eventos en vuelo. */
  async onModuleDestroy(): Promise<void> {
    await this.vaciarPendientes();
  }

  private async persistir(evento: EventoAuditable): Promise<void> {
    try {
      await this.prisma.auditoriaLog.create({
        data: {
          accion: recortar(evento.accion, MAX_ACCION),
          traceId: evento.traceId,
          usuarioId: evento.usuarioId ?? null,
          recursoAfectado:
            evento.recursoAfectado === undefined
              ? null
              : recortar(evento.recursoAfectado, MAX_RECURSO),
          // `Prisma.JsonNull` y no `null`: en una columna Json anulable son
          // cosas distintas —JSON null frente a SQL NULL— y Prisma rechaza
          // `null` a secas en tiempo de tipos.
          metadata:
            evento.metadata === undefined
              ? undefined
              : (evento.metadata as Prisma.InputJsonValue),
        },
      });
    } catch (causa) {
      // Respaldo critico en consola (§2). No se relanza: ver cabecera.
      this.logger.error(
        `[AUDITORIA NO PERSISTIDA] accion=${evento.accion} traceId=${evento.traceId} ` +
          `usuario=${evento.usuarioId ?? 'anonimo'} recurso=${evento.recursoAfectado ?? '-'}`,
        causa instanceof Error ? causa.stack : String(causa),
      );
    }
  }
}

/**
 * Recorta al limite del DDL.
 *
 * Preferible a dejar que PostgreSQL rechace el INSERT: un valor recortado sigue
 * siendo un evento auditado; un INSERT abortado es un evento perdido.
 */
function recortar(valor: string, maximo: number): string {
  return valor.length <= maximo ? valor : valor.slice(0, maximo);
}
