import { PERFIL_PACIENTE_REPOSITORY } from '../../shared/domain/ports/perfil-paciente.port';
import { PrismaPerfilPacienteRepository } from '../../shared/infrastructure/persistence/prisma-perfil-paciente.repository';
import { Module } from '@nestjs/common';

import { PERFIL_DOCTOR_REPOSITORY } from '../../shared/domain/ports/perfil-doctor.port';
import { RELOJ } from '../../shared/domain/ports/reloj.port';
import { PrismaPerfilDoctorRepository } from '../../shared/infrastructure/persistence/prisma-perfil-doctor.repository';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { RelojSistema } from '../../shared/infrastructure/services/reloj-sistema.service';
import { CsrfGuard } from '../../shared/presentation/guards/csrf.guard';
import { CambiarEstadoPresupuestoUseCase } from './application/use-cases/cambiar-estado-presupuesto.use-case';
import { CrearPresupuestoUseCase } from './application/use-cases/crear-presupuesto.use-case';
import { ListarPresupuestosUseCase } from './application/use-cases/listar-presupuestos.use-case';
import { ObtenerPresupuestoUseCase } from './application/use-cases/obtener-presupuesto.use-case';
import { PRESUPUESTO_REPOSITORY } from './domain/ports/presupuesto.repository.port';
import { PrismaPresupuestoRepository } from './infrastructure/persistence/prisma-presupuesto.repository';
import { PresupuestosController } from './presentation/controllers/presupuestos.controller';

/**
 * Modulo de Presupuestos.
 *
 * PROVEE EL RELOJ POR SU CUENTA, sin importar AuthModule. Es el modulo que
 * provoco el traslado del puerto a shared/: la deuda decia "cuando un tercer
 * modulo lo necesite", y este necesita la hora para dos reglas —fijar la
 * vigencia al enviar y rechazar la aceptacion de un presupuesto caducado—.
 * Mantenerlo en auth/ habria obligado al modulo de facturacion a importar el de
 * login.
 *
 * NO IMPORTA DoctoresModule, aunque necesite resolver el perfil de doctor del
 * emisor. Consume el PerfilDoctorPort del nucleo compartido, que hace la unica
 * pregunta que le hace falta.
 *
 * ESE PUERTO ERA LOCAL Y HA DEJADO DE SERLO. Este modulo lo duplico a
 * proposito desde Fichas Clinicas dejando escrita la regla: "un puerto se
 * comparte al TERCER consumidor, no al segundo". El catalogo de Tipos de
 * Tratamiento es ese tercero, asi que la copia local se retiro y el puerto subio
 * a shared/ — el mismo camino que ya recorrieron el RELOJ y `Dinero`. Cumplir la
 * condicion de cierre en cuanto se dispara es lo que evita que la regla se
 * convierta en una excusa permanente para duplicar.
 */
@Module({
  controllers: [PresupuestosController],
  providers: [
    CrearPresupuestoUseCase,
    ObtenerPresupuestoUseCase,
    ListarPresupuestosUseCase,
    CambiarEstadoPresupuestoUseCase,
    PrismaService,
    CsrfGuard,
    { provide: PRESUPUESTO_REPOSITORY, useClass: PrismaPresupuestoRepository },
    { provide: PERFIL_DOCTOR_REPOSITORY, useClass: PrismaPerfilDoctorRepository },
    { provide: RELOJ, useClass: RelojSistema },
    {
      /*
        Resuelve la ficha del solicitante cuando es un PACIENTE. Sin esto, el
        caso de uso no puede imponer el filtro por expediente propio y Nest
        falla al arrancar — que es el fallo que se prefiere: ruidoso y al
        instante, en vez de un listado que devuelve datos de mas.
      */
      provide: PERFIL_PACIENTE_REPOSITORY,
      useClass: PrismaPerfilPacienteRepository,
    },
  ],
})
export class PresupuestosModule {}
