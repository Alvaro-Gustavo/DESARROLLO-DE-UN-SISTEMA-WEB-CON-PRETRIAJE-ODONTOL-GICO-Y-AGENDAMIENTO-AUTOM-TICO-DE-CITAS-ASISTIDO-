import { Module } from '@nestjs/common';

import { PERFIL_PACIENTE_REPOSITORY } from '../../shared/domain/ports/perfil-paciente.port';
import { CifradoClinicoModule } from '../../shared/infrastructure/cifrado-clinico.module';
import { PrismaPerfilPacienteRepository } from '../../shared/infrastructure/persistence/prisma-perfil-paciente.repository';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { CsrfGuard } from '../../shared/presentation/guards/csrf.guard';
import { ClasificarTriajeUseCase } from './application/use-cases/clasificar-triaje.use-case';
import { ObtenerSesionTriajeUseCase } from './application/use-cases/obtener-sesion-triaje.use-case';
import { TRIAJE_REPOSITORY } from './domain/ports/triaje.repository.port';
import { PrismaTriajeRepository } from './infrastructure/persistence/prisma-triaje.repository';
import { TriajeController } from './presentation/controllers/triaje.controller';

/**
 * Modulo de triaje (Modulo 6, funcion 1).
 *
 * No importa IaModule: es `@Global`, asi que `LLM_PORT` ya esta resuelto. Los
 * guards de identidad y rol tambien son globales; aqui solo se declara el
 * CsrfGuard que usa el metodo mutante.
 *
 * `PERFIL_PACIENTE_REPOSITORY` SE PROVEE AQUI, no se importa de otro modulo, y es
 * la misma decision que tomaron Citas y Presupuestos: lo que se comparte es el
 * PUERTO —la pregunta «¿cual es la ficha de esta cuenta?»— y no el modulo. Entra
 * con el pretriaje virtual, porque es lo que permite imponer el `pacienteId`
 * desde el token en vez de aceptarlo del cuerpo.
 */
@Module({
  imports: [CifradoClinicoModule],
  controllers: [TriajeController],
  providers: [
    ClasificarTriajeUseCase,
    ObtenerSesionTriajeUseCase,
    PrismaService,
    CsrfGuard,
    { provide: TRIAJE_REPOSITORY, useClass: PrismaTriajeRepository },
    {
      provide: PERFIL_PACIENTE_REPOSITORY,
      useClass: PrismaPerfilPacienteRepository,
    },
  ],
})
export class TriajeModule {}
