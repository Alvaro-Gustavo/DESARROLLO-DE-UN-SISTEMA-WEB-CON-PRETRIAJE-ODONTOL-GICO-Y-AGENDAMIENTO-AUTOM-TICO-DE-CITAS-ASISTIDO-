import { Module } from '@nestjs/common';

import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { CsrfGuard } from '../../shared/presentation/guards/csrf.guard';
import { EliminarRecepcionistaUseCase } from './application/use-cases/eliminar-recepcionista.use-case';
import { ListarRecepcionistasUseCase } from './application/use-cases/listar-recepcionistas.use-case';
import { ObtenerMiPerfilUseCase } from './application/use-cases/obtener-mi-perfil.use-case';
import { ObtenerRecepcionistaUseCase } from './application/use-cases/obtener-recepcionista.use-case';
import { RegistrarRecepcionistaUseCase } from './application/use-cases/registrar-recepcionista.use-case';
import { RECEPCIONISTA_REPOSITORY } from './domain/ports/recepcionista.repository.port';
import { PrismaRecepcionistaRepository } from './infrastructure/persistence/prisma-recepcionista.repository';
import { RecepcionistasController } from './presentation/controllers/recepcionistas.controller';

/**
 * Modulo de Recepcionistas.
 *
 * No importa AuthModule, igual que DoctoresModule: ningun caso de uso de este
 * modulo necesita el RELOJ. Solo PacientesModule lo necesita, por
 * FechaNacimiento.
 *
 * Los guards de identidad y rol son globales (AppModule), asi que tampoco hay
 * que importarlos aqui: el modulo solo declara el CsrfGuard que usan sus
 * metodos mutantes.
 */
@Module({
  controllers: [RecepcionistasController],
  providers: [
    RegistrarRecepcionistaUseCase,
    ObtenerRecepcionistaUseCase,
    ObtenerMiPerfilUseCase,
    ListarRecepcionistasUseCase,
    EliminarRecepcionistaUseCase,
    PrismaService,
    CsrfGuard,
    { provide: RECEPCIONISTA_REPOSITORY, useClass: PrismaRecepcionistaRepository },
  ],
})
export class RecepcionistasModule {}
