import { Module } from '@nestjs/common';

import { RELOJ } from '../../shared/domain/ports/reloj.port';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { RelojSistema } from '../../shared/infrastructure/services/reloj-sistema.service';
import { CsrfGuard } from '../../shared/presentation/guards/csrf.guard';
import { ActualizarPacienteUseCase } from './application/use-cases/actualizar-paciente.use-case';
import { ListarPacientesUseCase } from './application/use-cases/listar-pacientes.use-case';
import { ObtenerMiFichaUseCase } from './application/use-cases/obtener-mi-ficha.use-case';
import { ObtenerPacienteUseCase } from './application/use-cases/obtener-paciente.use-case';
import { RegistrarPacienteUseCase } from './application/use-cases/registrar-paciente.use-case';
import { PACIENTE_REPOSITORY } from './domain/ports/paciente.repository.port';
import { PrismaPacienteRepository } from './infrastructure/persistence/prisma-paciente.repository';
import { PacientesController } from './presentation/controllers/pacientes.controller';

/**
 * Modulo de Pacientes.
 *
 * YA NO IMPORTA AuthModule. Lo hacia solo por el RELOJ —el reloj es una
 * dependencia explicita del dominio, ningun value object llama a `new Date()`
 * por su cuenta— y eso ataba el modulo de pacientes al de identidad por una
 * razon que no tiene que ver con identificar a nadie.
 *
 * Aquella arruga quedo anotada con su condicion de cierre: moverlo a shared/
 * cuando un tercer modulo lo pidiera. Presupuestos lo pidio —necesita la hora
 * para decidir si un presupuesto vencio—, asi que el puerto vive ahora en
 * shared/domain/ports/reloj.port y cada modulo lo provee por su cuenta, igual
 * que hace con PrismaService y CsrfGuard.
 */
@Module({
  controllers: [PacientesController],
  providers: [
    RegistrarPacienteUseCase,
    ObtenerPacienteUseCase,
    ObtenerMiFichaUseCase,
    ListarPacientesUseCase,
    ActualizarPacienteUseCase,
    PrismaService,
    CsrfGuard,
    { provide: PACIENTE_REPOSITORY, useClass: PrismaPacienteRepository },
    { provide: RELOJ, useClass: RelojSistema },
  ],
})
export class PacientesModule {}
