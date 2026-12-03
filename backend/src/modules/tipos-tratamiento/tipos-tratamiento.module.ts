import { Module } from '@nestjs/common';

import { PERFIL_DOCTOR_REPOSITORY } from '../../shared/domain/ports/perfil-doctor.port';
import { PrismaPerfilDoctorRepository } from '../../shared/infrastructure/persistence/prisma-perfil-doctor.repository';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { CsrfGuard } from '../../shared/presentation/guards/csrf.guard';
import { ActualizarTipoTratamientoUseCase } from './application/use-cases/actualizar-tipo-tratamiento.use-case';
import { CrearTipoTratamientoUseCase } from './application/use-cases/crear-tipo-tratamiento.use-case';
import { GestionarPortadaDeTratamientoUseCase } from './application/use-cases/gestionar-portada-de-tratamiento.use-case';
import { ListarTiposTratamientoUseCase } from './application/use-cases/listar-tipos-tratamiento.use-case';
import { ObtenerTipoTratamientoUseCase } from './application/use-cases/obtener-tipo-tratamiento.use-case';
import { ResponderFaqTratamientosUseCase } from './application/use-cases/responder-faq-tratamientos.use-case';
import { TIPO_TRATAMIENTO_REPOSITORY } from './domain/ports/tipo-tratamiento.repository.port';
import { ALMACEN_DE_IMAGENES } from '../servicios-portal/domain/ports/almacen-de-imagenes.port';
import { AlmacenDePortadasDeTratamientos } from '../servicios-portal/infrastructure/almacenamiento/almacen-en-disco';
import { PrismaTipoTratamientoRepository } from './infrastructure/persistence/prisma-tipo-tratamiento.repository';
import { FaqTratamientosController } from './presentation/controllers/faq-tratamientos.controller';
import { TiposTratamientoController } from './presentation/controllers/tipos-tratamiento.controller';

/**
 * Modulo del catalogo de Tipos de Tratamiento.
 *
 * ES EL CIMIENTO QUE FALTABA, y conviene decir por que llega el ultimo aunque
 * sea de los primeros en el orden de dependencias. `citas.tipo_tratamiento_id` y
 * `presupuesto_items.tipo_tratamiento_id` llevan apuntando aqui desde la
 * migracion inicial, pero no existia forma de crear una fila por la API: las
 * suites E2E de Citas, Presupuestos y Transacciones se las fabricaban con
 * `prisma.tipoTratamiento.create()` directo. Ese atajo probaba un sistema que
 * nadie podia usar, porque un cliente real no tiene acceso al cliente de Prisma.
 * Con este modulo, esas suites consumen la API de verdad.
 *
 * NO PROVEE EL RELOJ, a diferencia de Presupuestos: ninguna regla del catalogo
 * depende de la hora. Un tratamiento no caduca — se retira, y eso lo decide una
 * persona, no el paso del tiempo.
 *
 * NO IMPORTA DoctoresModule. Consume el PerfilDoctorPort del nucleo compartido,
 * cuyo unico metodo responde "¿que perfil de doctor corresponde a este usuario?".
 *
 * ES EL TERCER CONSUMIDOR DE ESE PUERTO, y por eso el puerto ya no es local de
 * nadie. Fichas Clinicas lo declaro primero, Presupuestos lo duplico a sabiendas
 * dejando escrita la condicion de cierre —"se comparte al TERCER consumidor, no
 * al segundo"—, y este modulo la disparo. Las dos copias se retiraron y el
 * puerto subio a shared/, el mismo camino que ya recorrieron el RELOJ y `Dinero`.
 * Lo que NO se movio es `DoctorSinPerfilError`: se comparte la pregunta, no la
 * respuesta, porque el mensaje accionable depende de lo que el usuario intentaba
 * hacer.
 */
@Module({
  controllers: [TiposTratamientoController, FaqTratamientosController],
  providers: [
    CrearTipoTratamientoUseCase,
    ListarTiposTratamientoUseCase,
    ObtenerTipoTratamientoUseCase,
    ActualizarTipoTratamientoUseCase,
    GestionarPortadaDeTratamientoUseCase,
    /*
      FAQ de tratamientos (Modulo 6, funcion 4). Vive aqui y no en un modulo
      propio porque es RAG sobre ESTE catalogo: consume el mismo repositorio y
      serializa con el mismo mapeador que el listado, que es lo que garantiza
      que el precio que cita el asistente sea el que devuelve la API.

      No hace falta importar IaModule: es @Global.
    */
    ResponderFaqTratamientosUseCase,
    PrismaService,
    CsrfGuard,
    {
      provide: TIPO_TRATAMIENTO_REPOSITORY,
      useClass: PrismaTipoTratamientoRepository,
    },
    { provide: PERFIL_DOCTOR_REPOSITORY, useClass: PrismaPerfilDoctorRepository },
    /*
      Portadas del catalogo. El MISMO puerto que el portal, con su propia
      carpeta: este modulo escribe y borra solo en `uploads/tratamientos`. El
      middleware de ServiciosPortalModule ya sirve todo `/uploads`, asi que no
      hay que publicar nada mas.
    */
    { provide: ALMACEN_DE_IMAGENES, useClass: AlmacenDePortadasDeTratamientos },
  ],
})
export class TiposTratamientoModule {}
