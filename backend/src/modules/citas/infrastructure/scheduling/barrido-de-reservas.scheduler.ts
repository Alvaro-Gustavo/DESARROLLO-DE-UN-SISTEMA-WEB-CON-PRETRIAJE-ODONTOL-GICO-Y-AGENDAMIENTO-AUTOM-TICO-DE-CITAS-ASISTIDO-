import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { ExpirarReservasVencidasUseCase } from '../../application/use-cases/expirar-reservas-vencidas.use-case';

/**
 * Planificador del barrido de reservas vencidas (RN-05).
 *
 * VIVE EN INFRAESTRUCTURA, no en aplicacion, y la ubicacion es la decision: `@Cron`
 * es un detalle del framework igual que `@Controller`. Un planificador es un
 * adaptador de ENTRADA —dispara un caso de uso desde un estimulo externo, aqui el
 * paso del tiempo en vez de una peticion HTTP—, asi que pertenece al mismo nivel
 * que el controlador. El caso de uso no sabe que existe un cron, y por eso se puede
 * invocar desde una prueba sin esperar a que salte.
 *
 * CADA CINCO MINUTOS, y el numero sale de la regla, no del gusto. El plazo de
 * retencion mas corto que RN-05 admite es «hasta 2 h antes del inicio», asi que un
 * retraso de cinco minutos en liberar la franja deja todavia 1 h 55 min para que
 * otro paciente la tome. Barrer cada minuto multiplicaria por cinco las consultas
 * para adelantar una liberacion que nadie esta esperando en ese segundo; barrer
 * cada hora dejaria huecos bloqueados hasta 59 minutos despues de vencer, y en una
 * agenda de bloques de 30 min eso son dos huecos perdidos.
 *
 * NO HACE FALTA COORDINACION ENTRE INSTANCIAS. Si mañana corren dos procesos del
 * backend, los dos ejecutaran su cron y los dos llamaran al barrido. No pasa nada:
 * `expirarReservasVencidas` filtra por `estado = 'RESERVADA'` dentro de la misma
 * sentencia, de modo que el segundo no encuentra filas. Esa idempotencia es lo que
 * permite programarlo en proceso sin Redis ni un cerrojo distribuido — que es
 * relevante porque Redis no esta instalado.
 *
 * LOS ERRORES SE REGISTRAN Y SE TRAGAN. Una excepcion que escapa de un `@Cron` no
 * tiene a quien devolverse: no hay peticion, no hay cliente y no hay filtro global
 * que la traduzca. Dejarla escapar la convertiria en un rechazo de promesa no
 * gestionado, que segun la configuracion del runtime puede tumbar el proceso — y
 * tumbar el backend porque un barrido fallo seria una reaccion desproporcionada a
 * un hueco que se libera cinco minutos mas tarde. La siguiente pasada reintenta
 * sola, porque el barrido es idempotente.
 */
@Injectable()
export class BarridoDeReservasScheduler {
  private readonly logger = new Logger(BarridoDeReservasScheduler.name);

  constructor(
    private readonly expirarReservas: ExpirarReservasVencidasUseCase,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES, { name: 'barrido-reservas-vencidas' })
  async barrer(): Promise<void> {
    try {
      await this.expirarReservas.ejecutar();
    } catch (error) {
      this.logger.error(
        'El barrido de reservas vencidas fallo; se reintentara en la siguiente pasada',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
