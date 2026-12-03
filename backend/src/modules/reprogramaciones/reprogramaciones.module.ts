import { Module } from '@nestjs/common';

import { PERFIL_PACIENTE_REPOSITORY } from '../../shared/domain/ports/perfil-paciente.port';
import { RELOJ } from '../../shared/domain/ports/reloj.port';
import { PrismaPerfilPacienteRepository } from '../../shared/infrastructure/persistence/prisma-perfil-paciente.repository';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { CsrfGuard } from '../../shared/presentation/guards/csrf.guard';
import { RelojSistema } from '../../shared/infrastructure/services/reloj-sistema.service';
import { ListarMisReprogramacionesUseCase } from './application/use-cases/listar-mis-reprogramaciones.use-case';
import { ListarReprogramacionesPendientesUseCase } from './application/use-cases/listar-reprogramaciones-pendientes.use-case';
import { ResolverReprogramacionUseCase } from './application/use-cases/resolver-reprogramacion.use-case';
import { SolicitarReprogramacionUseCase } from './application/use-cases/solicitar-reprogramacion.use-case';
import { SOLICITUD_REPROGRAMACION_REPOSITORY } from './domain/ports/solicitud-reprogramacion.repository.port';
import { PrismaSolicitudReprogramacionRepository } from './infrastructure/persistence/prisma-solicitud-reprogramacion.repository';
import { BandejaReprogramacionesController } from './presentation/controllers/bandeja-reprogramaciones.controller';
import { ReprogramacionesController } from './presentation/controllers/reprogramaciones.controller';

/**
 * Modulo del tramite de reprogramacion (RN-12, RN-13).
 *
 * NO IMPORTA `CitasModule`, y es la decision estructural del modulo. Necesita
 * leer `citas` —estado, inicio, veces reprogramada y de quien es— pero lo hace
 * por su propio puerto y su propio adaptador, no pidiendole la entidad `Cita` al
 * modulo vecino.
 *
 * La doctrina del proyecto ya lo decia —«lo que se acopla es una pregunta, no un
 * modulo»— y aqui hay un motivo concreto que la confirma: la entidad `Cita` **no
 * lleva `vecesReprogramada`**. Esa columna existe desde la fase 1 y nadie la habia
 * leido; para obtenerla por `CitaRepositoryPort` habria que ampliar la entidad, su
 * mapeador y su respuesta HTTP de un modulo al que el dato no le sirve para nada.
 * Importar el modulo habria arrastrado, de paso, sus seis casos de uso y sus
 * dependencias.
 *
 * REPITE LOS PROVEEDORES COMPARTIDOS —`RELOJ` y `PERFIL_PACIENTE_REPOSITORY`— en
 * vez de importar el modulo que los tiene. Es lo mismo que hacen Citas y
 * Presupuestos, y la razon esta escrita en `perfil-paciente.port.ts`: lo que se
 * comparte es la PREGUNTA, en `shared/`, y cada modulo la cablea. Un
 * `SharedModule` global que exportara todo haria que cualquier modulo pudiera usar
 * cualquier adaptador sin declararlo, y entonces el grafo de dependencias dejaria
 * de estar en los archivos.
 *
 * EL RELOJ ES OBLIGATORIO AQUI, no una comodidad para las pruebas: la regla de las
 * 24 h compara contra «ahora», y sin el puerto esa comparacion solo seria
 * comprobable esperando. Con el, los casos limite se prueban en microsegundos y de
 * forma determinista — que es la unica manera de que un umbral no produzca pruebas
 * intermitentes.
 */
@Module({
  /*
    DOS CONTROLADORES, UNO POR ACTO DE RN-12.

    `ReprogramacionesController` sirve `/citas/:id/reprogramaciones` —el paciente
    solicita sobre una cita concreta— y `BandejaReprogramacionesController` sirve
    `/reprogramaciones` —recepcion lista y resuelve tramites—. Son dos prefijos
    porque son dos recursos distintos: uno es subrecurso de una cita y el otro una
    coleccion que las atraviesa todas.

    Partirlos tambien separa los decoradores: cada controlador declara UN conjunto
    de roles y ninguno mezcla los dos actos, asi que no existe el metodo al que
    alguien anada por descuido el rol equivocado.
  */
  controllers: [ReprogramacionesController, BandejaReprogramacionesController],
  providers: [
    SolicitarReprogramacionUseCase,
    ListarReprogramacionesPendientesUseCase,
    ResolverReprogramacionUseCase,
    ListarMisReprogramacionesUseCase,
    PrismaService,
    CsrfGuard,
    {
      provide: SOLICITUD_REPROGRAMACION_REPOSITORY,
      useClass: PrismaSolicitudReprogramacionRepository,
    },
    { provide: RELOJ, useClass: RelojSistema },
    {
      provide: PERFIL_PACIENTE_REPOSITORY,
      useClass: PrismaPerfilPacienteRepository,
    },
  ],
})
export class ReprogramacionesModule {}
