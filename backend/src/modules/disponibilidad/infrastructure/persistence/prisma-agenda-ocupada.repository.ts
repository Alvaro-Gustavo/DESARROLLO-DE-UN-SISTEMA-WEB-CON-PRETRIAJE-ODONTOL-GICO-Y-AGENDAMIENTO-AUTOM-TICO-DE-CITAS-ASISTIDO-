import { Injectable } from '@nestjs/common';
import { EstadoCita as EstadoCitaPrisma } from '@prisma/client';

import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import {
  AgendaOcupadaPort,
  TramoOcupado,
} from '../../domain/ports/agenda-ocupada.port';

/**
 * Estados que NO ocupan agenda.
 *
 * Es la MISMA lista que el predicado de `excl_citas_doctor_sin_solapamiento`:
 *
 *   WHERE (estado <> 'CANCELADA' AND estado <> 'EXPIRADA')
 *
 * La paridad es obligatoria, no casual. Si esta lista fuera mas corta que la del
 * EXCLUDE, la rejilla esconderia huecos que el motor si aceptaria y la franja de
 * una reserva vencida no volveria a ofertarse — que es precisamente lo que RN-05
 * exige. Si fuera mas larga, ofertaria huecos que el INSERT rechazaria con un
 * 23P01, y el paciente veria un conflicto despues de elegir.
 *
 * Se declara aqui, en infraestructura, porque es la traduccion del predicado SQL.
 * El dominio ya tiene su version en `ocupaAgenda` del modulo de Citas; que haya
 * dos no es duplicacion accidental: son dos lados del mismo contrato, y la prueba
 * E2E los compara contra el constraint real para que no se separen.
 */
const NO_OCUPAN_AGENDA: readonly EstadoCitaPrisma[] = [
  EstadoCitaPrisma.CANCELADA,
  EstadoCitaPrisma.EXPIRADA,
];

@Injectable()
export class PrismaAgendaOcupadaRepository implements AgendaOcupadaPort {
  constructor(private readonly prisma: PrismaService) {}

  async tramosOcupados(
    doctorId: string,
    desde: Date,
    hasta: Date,
  ): Promise<readonly TramoOcupado[]> {
    /*
      SOLAPAMIENTO, NO CONTENCION.

      La condicion es `inicio < hasta AND fin > desde`, que es la traduccion de
      `&&` sobre rangos semiabiertos. Filtrar por `inicio >= desde` seria el error
      facil: una cita de 08:30 a 09:30 no apareceria al consultar desde las 09:00
      y la rejilla ofertaria las 09:00 como libre. Es el mismo cuidado que
      documenta `PrismaCitaRepository.listar` sobre su ventana.

      `select` pide SOLO los dos instantes. No es microoptimizacion: es que este
      adaptador no debe poder devolver el paciente aunque alguien anada el campo
      al tipo mas adelante.
    */
    const filas = await this.prisma.cita.findMany({
      where: {
        doctorId,
        fechaHoraInicio: { lt: hasta },
        fechaHoraFin: { gt: desde },
        estado: { notIn: [...NO_OCUPAN_AGENDA] },
      },
      select: { fechaHoraInicio: true, fechaHoraFin: true },
      orderBy: { fechaHoraInicio: 'asc' },
    });

    return filas.map((fila) => ({
      inicio: fila.fechaHoraInicio,
      fin: fila.fechaHoraFin,
    }));
  }
}
