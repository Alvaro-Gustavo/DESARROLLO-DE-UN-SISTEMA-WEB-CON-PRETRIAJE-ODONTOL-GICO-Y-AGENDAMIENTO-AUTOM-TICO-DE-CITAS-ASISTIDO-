import { Injectable, MessageEvent, OnModuleDestroy } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  Observable,
  Subject,
  filter,
  interval,
  map,
  merge,
  of,
  takeUntil,
  timer,
} from 'rxjs';

import { RolUsuario } from '../../auth/domain/entities/usuario.entity';
import {
  DestinoEnVivo,
  EVENTO_NOTIFICACION_CREADA,
  NotificacionCreada,
} from '../domain/aviso-en-vivo';

/**
 * Un evento `latido` cada 25 s mantiene la conexion viva a traves del proxy de
 * Next (que corta a los 60 s de inactividad) y de cualquier balanceador
 * intermedio, que suelen cortar entre 30 y 120 s. El navegador lo ignora: el
 * frontend solo escucha `aviso`.
 */
export const LATIDO_MS = 25_000;

/** Lo que espera el navegador antes de reconectar si la conexion se corta. */
export const REINTENTO_MS = 10_000;

export interface Suscriptor {
  readonly id: string;
  readonly rol: RolUsuario;
}

const esPara = (destino: DestinoEnVivo, s: Suscriptor): boolean =>
  'rol' in destino ? destino.rol === s.rol : destino.usuarioId === s.id;

/**
 * El canal de la campanita: UN oyente del evento interno, N conexiones SSE.
 *
 * POR QUE NO SOBRECARGA EL SERVIDOR:
 *
 *   - Una conexion SSE abierta es un socket HTTP en espera, sin hilo propio:
 *     Node atiende miles en el mismo bucle de eventos. No hay sondeo: el
 *     navegador no pregunta «¿hay algo?» cada N segundos, el servidor escribe
 *     solo cuando hay algo.
 *   - Hay UN `@OnEvent` para todo el proceso, no uno por conexion. Cada
 *     conexion es una suscripcion a un `Subject` en memoria con un `filter` por
 *     destinatario: publicar cuesta recorrer las suscripciones, sin consultas.
 *     La unica lectura a la base es la del publicador, una por aviso, no una
 *     por conexion.
 *   - Cuando el navegador cierra la pestana, Nest cancela la suscripcion y el
 *     `interval` del latido se detiene: no quedan temporizadores huerfanos.
 *   - Cada flujo se cierra solo al caducar el access token. Asi una sesion
 *     revocada o expirada no sigue recibiendo avisos indefinidamente: el
 *     navegador reconecta, y el guard vuelve a comprobar la cookie.
 *
 * LIMITE CONOCIDO: el `Subject` es del proceso. Con dos instancias detras de un
 * balanceador, un aviso emitido en una no llega a las conexiones de la otra; ese
 * dia hara falta un bus compartido (Redis pub/sub, Postgres LISTEN/NOTIFY).
 * Hoy hay una sola instancia, como asumen el barrido y el despachador.
 */
@Injectable()
export class CanalDeAvisosEnVivo implements OnModuleDestroy {
  private readonly avisos = new Subject<NotificacionCreada>();
  /** Al apagar el proceso, cierra todos los flujos abiertos de una vez. */
  private readonly apagado = new Subject<void>();

  @OnEvent(EVENTO_NOTIFICACION_CREADA)
  recibir(evento: NotificacionCreada): void {
    this.avisos.next(evento);
  }

  flujoPara(suscriptor: Suscriptor, duracionMs: number): Observable<MessageEvent> {
    const conectado: MessageEvent = {
      type: 'conectado',
      data: {},
      retry: REINTENTO_MS,
    };

    const avisos = this.avisos.pipe(
      filter((evento) => esPara(evento.destino, suscriptor)),
      map((evento): MessageEvent => ({
        type: 'aviso',
        id: evento.aviso.id,
        data: evento.aviso,
      })),
    );

    const latidos = interval(LATIDO_MS).pipe(
      map((): MessageEvent => ({ type: 'latido', data: '' })),
    );

    return merge(of(conectado), avisos, latidos).pipe(
      takeUntil(merge(timer(duracionMs), this.apagado)),
    );
  }

  onModuleDestroy(): void {
    this.apagado.next();
    this.apagado.complete();
    this.avisos.complete();
  }
}
