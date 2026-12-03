import { Module } from '@nestjs/common';

import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { CsrfGuard } from '../../shared/presentation/guards/csrf.guard';
import { ALMACEN_DE_IMAGENES } from '../servicios-portal/domain/ports/almacen-de-imagenes.port';
import { AlmacenDeFotosDeDoctores } from '../servicios-portal/infrastructure/almacenamiento/almacen-en-disco';
import { ActualizarDoctorUseCase } from './application/use-cases/actualizar-doctor.use-case';
import { GestionarMiPerfilPublicoUseCase } from './application/use-cases/gestionar-mi-perfil-publico.use-case';
import { ListarDoctoresUseCase } from './application/use-cases/listar-doctores.use-case';
import { ObtenerDoctorUseCase } from './application/use-cases/obtener-doctor.use-case';
import { ObtenerMiPerfilUseCase } from './application/use-cases/obtener-mi-perfil.use-case';
import { RegistrarDoctorUseCase } from './application/use-cases/registrar-doctor.use-case';
import { DIRECTORIO_DE_EQUIPO } from './domain/ports/directorio-de-equipo.port';
import { DOCTOR_REPOSITORY } from './domain/ports/doctor.repository.port';
import { PrismaDirectorioDeEquipoRepository } from './infrastructure/persistence/prisma-directorio-de-equipo.repository';
import { PrismaDoctorRepository } from './infrastructure/persistence/prisma-doctor.repository';
import { DoctoresController } from './presentation/controllers/doctores.controller';
import { EquipoPublicoController } from './presentation/controllers/equipo-publico.controller';

/**
 * Modulo de Doctores.
 *
 * A diferencia de PacientesModule NO importa AuthModule: ningun caso de uso de
 * este modulo necesita el RELOJ. Los value objects de Doctor —especialidad y
 * colegiatura— no dependen de la fecha, mientras que FechaNacimiento si.
 *
 * Los guards de identidad y rol son globales (AppModule), asi que tampoco hay
 * que importarlos aqui: el modulo solo declara el CsrfGuard que usan sus
 * metodos mutantes.
 */
@Module({
  controllers: [DoctoresController, EquipoPublicoController],
  providers: [
    RegistrarDoctorUseCase,
    ObtenerDoctorUseCase,
    ObtenerMiPerfilUseCase,
    ListarDoctoresUseCase,
    ActualizarDoctorUseCase,
    GestionarMiPerfilPublicoUseCase,
    PrismaService,
    CsrfGuard,
    { provide: DOCTOR_REPOSITORY, useClass: PrismaDoctorRepository },
    /*
      Perfil publico (2026-10-09): el directorio «Nuestro equipo» se lee por su
      propio puerto de solo lectura, y las fotos usan el MISMO almacen del CMS
      con su carpeta `uploads/doctores`. El middleware de ServiciosPortalModule
      ya sirve todo `/uploads`.
    */
    { provide: DIRECTORIO_DE_EQUIPO, useClass: PrismaDirectorioDeEquipoRepository },
    { provide: ALMACEN_DE_IMAGENES, useClass: AlmacenDeFotosDeDoctores },
  ],
})
export class DoctoresModule {}
