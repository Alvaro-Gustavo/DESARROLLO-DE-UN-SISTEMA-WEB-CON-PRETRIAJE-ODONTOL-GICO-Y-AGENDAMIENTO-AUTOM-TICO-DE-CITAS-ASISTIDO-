import { Module } from '@nestjs/common';

import { RELOJ } from '../../shared/domain/ports/reloj.port';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { RelojSistema } from '../../shared/infrastructure/services/reloj-sistema.service';
import { HORARIO_REPOSITORY } from '../horarios/domain/ports/horario.repository.port';
import { PrismaHorarioRepository } from '../horarios/infrastructure/persistence/prisma-horario.repository';
import { ConsultarDisponibilidadUseCase } from './application/use-cases/consultar-disponibilidad.use-case';
import { AGENDA_OCUPADA } from './domain/ports/agenda-ocupada.port';
import { PrismaAgendaOcupadaRepository } from './infrastructure/persistence/prisma-agenda-ocupada.repository';
import { DisponibilidadController } from './presentation/controllers/disponibilidad.controller';

/**
 * Modulo de Disponibilidad (RF-06, RN-01, RN-03, RN-04).
 *
 * Es el modulo que `HorariosModule` anunciaba en su propia nota: «quien si
 * necesitara el reloj es el generador de rejilla, que vive en el modulo de
 * disponibilidad». Aqui esta, y es un modulo aparte por tres motivos:
 *
 *   1. NECESITA EL RELOJ y Horarios no. La anticipacion minima de RN-03 se mide
 *      contra «ahora»; una jornada laboral no. Meter `RELOJ` en Horarios habria
 *      dado a cinco casos de uso una dependencia que ninguno usa.
 *   2. CRUZA DOS AGREGADOS. Lee la jornada y las excepciones de Horarios, y los
 *      tramos tomados de Citas. No es el dueno de ninguno de los dos: es un
 *      consumidor que los combina, y eso es una responsabilidad propia.
 *   3. TIENE OTRO PUBLICO. Las 6 rutas de Horarios son personal de la clinica; esta
 *      la llama el PACIENTE. Compartir modulo sugeriria una politica de acceso
 *      comun que no existe.
 *
 * NO IMPORTA HorariosModule NI CitasModule. Registra el adaptador de horarios
 * contra su puerto —misma clase, instancia propia, sin estado que compartir— y
 * define su propio `AgendaOcupadaPort` en vez de reutilizar `CitaRepositoryPort`.
 * Es el criterio que ya aplican TiposTratamiento, FichasClinicas, Presupuestos y
 * Horarios: lo que se acopla es una pregunta, no un modulo.
 *
 * Reutilizar `PrismaHorarioRepository` tiene una consecuencia buena que conviene
 * dejar escrita: la paridad con el EXCLUDE y la semantica semiabierta de las
 * bandas se definen UNA vez. Si Disponibilidad tuviera su propia lectura de
 * `horarios_laborales`, las dos podrian divergir sin que nada avisara.
 *
 * Sin CsrfGuard: el unico endpoint es un GET.
 */
@Module({
  controllers: [DisponibilidadController],
  providers: [
    ConsultarDisponibilidadUseCase,
    PrismaService,
    { provide: HORARIO_REPOSITORY, useClass: PrismaHorarioRepository },
    { provide: AGENDA_OCUPADA, useClass: PrismaAgendaOcupadaRepository },
    { provide: RELOJ, useClass: RelojSistema },
  ],
})
export class DisponibilidadModule {}
