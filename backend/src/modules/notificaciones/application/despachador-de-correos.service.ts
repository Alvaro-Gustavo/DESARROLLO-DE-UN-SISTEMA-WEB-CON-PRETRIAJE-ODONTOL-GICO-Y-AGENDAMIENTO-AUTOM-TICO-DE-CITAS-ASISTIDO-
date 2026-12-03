import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';

import { RELOJ, RelojPort } from '../../../shared/domain/ports/reloj.port';
import {
  COLA_DE_CORREOS,
  ColaDeCorreosPort,
} from '../domain/ports/cola-de-correos.port';
import {
  TRANSPORTE_DE_CORREO,
  TransporteDeCorreoPort,
} from '../domain/ports/transporte-de-correo.port';
import { NotificacionesEmailService } from './notificaciones-email.service';

/** Intentos antes de dar un correo por FALLIDO. */
export const INTENTOS_MAXIMOS = 5;
/** Correos por pasada: acota cuanto tarda una pasada con el SMTP lento. */
const LOTE = 20;

/**
 * Saca de la cola `notificaciones` los correos pendientes y los envia.
 *
 * POR QUE UNA COLA Y NO ENVIAR EN LA PETICION: un SMTP caido o lento no puede
 * convertir una reserva en un 500, ni hacer esperar al paciente diez segundos.
 * La peticion solo escribe una fila; este proceso la envia despues, y si falla
 * reintenta con espera creciente (1, 2, 4, 8 minutos) hasta INTENTOS_MAXIMOS.
 *
 * EN PROCESO Y SIN COORDINACION, como el barrido de reservas: hoy hay una sola
 * instancia. `enCurso` evita que dos pasadas se solapen si una tarda mas que
 * el intervalo.
 *
 * SIN TRANSPORTE CONFIGURADO NO HACE NADA: los avisos se quedan PENDIENTES y
 * salen cuando se configure el SMTP. No se marcan como fallidos por algo que no
 * es culpa de ellos.
 */
@Injectable()
export class DespachadorDeCorreos {
  private readonly logger = new Logger(DespachadorDeCorreos.name);
  private enCurso = false;

  constructor(
    @Inject(COLA_DE_CORREOS) private readonly cola: ColaDeCorreosPort,
    @Inject(TRANSPORTE_DE_CORREO)
    private readonly transporte: TransporteDeCorreoPort,
    private readonly correos: NotificacionesEmailService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  @Interval('despacho-de-correos', 30_000)
  async procesarPendientes(): Promise<number> {
    if (!this.transporte.configurado || this.enCurso) {
      return 0;
    }

    this.enCurso = true;
    let enviados = 0;

    try {
      const pendientes = await this.cola.pendientes(this.reloj.ahora(), LOTE);

      for (const pendiente of pendientes) {
        try {
          const datos = await this.cola.datosDe(pendiente);

          if (datos === null) {
            // La cita o el destinatario desaparecieron, o es un recordatorio de
            // una cita que ya no esta firme: no hay nada que componer.
            await this.cola.marcarFallo(pendiente.id, 'Sin datos de la cita', null);
            continue;
          }

          await this.correos.enviar(pendiente.tipo, datos);
          await this.cola.marcarEnviado(pendiente.id, this.reloj.ahora());
          enviados += 1;
        } catch (error) {
          const intentos = pendiente.intentos + 1;
          const motivo = error instanceof Error ? error.message : String(error);
          const reintentarEn =
            intentos >= INTENTOS_MAXIMOS
              ? null
              : new Date(this.reloj.ahora().getTime() + 2 ** (intentos - 1) * 60_000);

          this.logger.warn(
            `No se pudo enviar el aviso ${pendiente.id} (${pendiente.tipo}), intento ${intentos}: ${motivo}`,
          );
          await this.cola.marcarFallo(pendiente.id, motivo, reintentarEn);
        }
      }
    } catch (error) {
      this.logger.error(
        'Fallo la pasada del despachador de correos',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.enCurso = false;
    }

    return enviados;
  }
}
