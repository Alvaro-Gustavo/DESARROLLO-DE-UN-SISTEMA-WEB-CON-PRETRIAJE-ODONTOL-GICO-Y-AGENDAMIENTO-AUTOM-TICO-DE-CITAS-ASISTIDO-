import { Module } from '@nestjs/common';

import { PERFIL_DOCTOR_REPOSITORY } from '../../shared/domain/ports/perfil-doctor.port';
import { PrismaPerfilDoctorRepository } from '../../shared/infrastructure/persistence/prisma-perfil-doctor.repository';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { CsrfGuard } from '../../shared/presentation/guards/csrf.guard';
import { DefinirJornadaUseCase } from './application/use-cases/definir-jornada.use-case';
import { EliminarExcepcionUseCase } from './application/use-cases/eliminar-excepcion.use-case';
import { ListarExcepcionesUseCase } from './application/use-cases/listar-excepciones.use-case';
import { ObtenerJornadaUseCase } from './application/use-cases/obtener-jornada.use-case';
import { RegistrarExcepcionUseCase } from './application/use-cases/registrar-excepcion.use-case';
import { HORARIO_REPOSITORY } from './domain/ports/horario.repository.port';
import { PrismaHorarioRepository } from './infrastructure/persistence/prisma-horario.repository';
import { ExcepcionesHorarioController } from './presentation/controllers/excepciones-horario.controller';
import { HorariosController } from './presentation/controllers/horarios.controller';

/**
 * Modulo de Horarios Laborales (RN-02, RF-18).
 *
 * Primera pieza de la cadena de reserva: sin jornada declarada no hay huecos que
 * ofertar, y sin huecos no hay reserva, ni pago anticipado, ni reprogramacion.
 * Hasta ahora el sistema no tenia NINGUN modelo de horario, de modo que la
 * agenda aceptaba una cita a las tres de la manana de un domingo porque no habia
 * nada con lo que contrastarla.
 *
 * NO IMPORTA DoctoresModule, y es deliberado. Necesita dos cosas de Doctores
 * —resolver el perfil del solicitante y comprobar que un doctor existe— y las
 * obtiene sin arrastrar el repositorio entero con sus altas, bajas y
 * actualizaciones de colegiatura:
 *
 *   - `PerfilDoctorPort`, el puerto compartido, para usuario -> doctor.
 *   - `existeDoctor` en su propio repositorio, que es una consulta de existencia
 *     de una sola columna.
 *
 * La superficie acoplada es una funcion, no un modulo. Mismo criterio que
 * TiposTratamiento, FichasClinicas y Presupuestos.
 *
 * Tampoco importa AuthModule: ningun caso de uso de este modulo necesita el
 * RELOJ. Las excepciones llevan una fecha que viene del cliente, no de "ahora";
 * quien si necesitara el reloj es el generador de rejilla, que vive en el modulo
 * de disponibilidad.
 *
 * Los guards de identidad y rol son globales (AppModule), asi que solo se
 * declara el CsrfGuard que usan los metodos mutantes.
 */
@Module({
  controllers: [HorariosController, ExcepcionesHorarioController],
  providers: [
    DefinirJornadaUseCase,
    ObtenerJornadaUseCase,
    RegistrarExcepcionUseCase,
    ListarExcepcionesUseCase,
    EliminarExcepcionUseCase,
    PrismaService,
    CsrfGuard,
    { provide: HORARIO_REPOSITORY, useClass: PrismaHorarioRepository },
    {
      provide: PERFIL_DOCTOR_REPOSITORY,
      useClass: PrismaPerfilDoctorRepository,
    },
  ],
})
export class HorariosModule {}
