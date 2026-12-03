import { Inject, Injectable } from '@nestjs/common';

import { RELOJ, RelojPort } from '../../../shared/domain/ports/reloj.port';
import { FechaLocal } from '../../disponibilidad/domain/value-objects/fecha-local.vo';
import {
  COLA_DE_CORREOS,
  ColaDeCorreosPort,
} from '../domain/ports/cola-de-correos.port';

export interface ResultadoDeRecordatorios {
  /** El dia recordado, `YYYY-MM-DD` en la zona de la clinica. */
  readonly dia: string;
  /** Cuantos recordatorios se encolaron en ESTA pasada. */
  readonly encolados: number;
}

/**
 * Encola el recordatorio de cada cita firme de MANANA.
 *
 * «MANANA» ES EL DIA SIGUIENTE EN LA PAZ, no en UTC. A las 21:00 en La Paz ya
 * es el dia siguiente en UTC, y tomar «manana» desde ahi recordaria las citas de
 * pasado manana. `FechaLocal` es el unico sitio del sistema que hace esa
 * conversion, y aqui se reutiliza en vez de repetirla.
 *
 * NO ENVIA NADA: escribe filas en la cola y el `DespachadorDeCorreos` las saca
 * en su siguiente pasada, con los mismos reintentos que cualquier otro aviso.
 *
 * IDEMPOTENTE: ejecutarlo dos veces el mismo dia no duplica recordatorios (lo
 * garantiza un indice unico en la base, ver `encolarRecordatorios`).
 */
@Injectable()
export class EncolarRecordatoriosUseCase {
  constructor(
    @Inject(COLA_DE_CORREOS) private readonly cola: ColaDeCorreosPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  async ejecutar(): Promise<ResultadoDeRecordatorios> {
    const manana = FechaLocal.delInstante(this.reloj.ahora()).sumarDias(1);
    const encolados = await this.cola.encolarRecordatorios(
      manana.inicioDelDia(),
      manana.finDelDia(),
    );

    return { dia: manana.toString(), encolados };
  }
}
