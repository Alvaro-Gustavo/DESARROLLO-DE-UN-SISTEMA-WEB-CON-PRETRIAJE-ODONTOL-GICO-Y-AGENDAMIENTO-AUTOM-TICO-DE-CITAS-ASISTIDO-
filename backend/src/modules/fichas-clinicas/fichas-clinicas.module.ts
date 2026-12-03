import { Module } from '@nestjs/common';

import { PERFIL_DOCTOR_REPOSITORY } from '../../shared/domain/ports/perfil-doctor.port';
import { RELOJ } from '../../shared/domain/ports/reloj.port';
import { PrismaPerfilDoctorRepository } from '../../shared/infrastructure/persistence/prisma-perfil-doctor.repository';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { RelojSistema } from '../../shared/infrastructure/services/reloj-sistema.service';
import { CsrfGuard } from '../../shared/presentation/guards/csrf.guard';
import { ConfirmarDocumentacionClinicaUseCase } from './application/use-cases/confirmar-documentacion-clinica.use-case';
import { ConsultarOdontogramaUseCase } from './application/use-cases/consultar-odontograma.use-case';
import { ExtraerDocumentacionClinicaUseCase } from './application/use-cases/extraer-documentacion-clinica.use-case';
import { ListarHistorialClinicoUseCase } from './application/use-cases/listar-historial-clinico.use-case';
import { ObtenerFichaClinicaUseCase } from './application/use-cases/obtener-ficha-clinica.use-case';
import { RegistrarEstadoPiezaUseCase } from './application/use-cases/registrar-estado-pieza.use-case';
import { RegistrarFichaClinicaUseCase } from './application/use-cases/registrar-ficha-clinica.use-case';
import { TranscribirDictadoUseCase } from './application/use-cases/transcribir-dictado.use-case';
import { CIFRADOR } from './domain/ports/cifrador.port';
import { FICHA_CLINICA_REPOSITORY } from './domain/ports/ficha-clinica.repository.port';
import { PrismaFichaClinicaRepository } from './infrastructure/persistence/prisma-ficha-clinica.repository';
import { AesGcmCifrador } from './infrastructure/services/aes-gcm-cifrador.service';
import { DocumentacionClinicaController } from './presentation/controllers/documentacion-clinica.controller';
import { FichasClinicasController } from './presentation/controllers/fichas-clinicas.controller';
import { OdontogramasController } from './presentation/controllers/odontogramas.controller';

/**
 * Modulo de Fichas Clinicas y Odontograma.
 *
 * NO IMPORTA DoctoresModule, aunque necesite resolver el perfil de doctor del
 * solicitante. Consume en su lugar el PerfilDoctorPort del nucleo compartido,
 * que hace la unica pregunta que le hace falta: "¿que perfil de doctor
 * corresponde a este usuario?". Arrastrar el modulo entero de Doctores habria
 * traido tambien sus reglas de autorizacion hasta un modulo cuyo criterio de
 * acceso es distinto y mas estricto, que es la clase de contagio que produjo el
 * bug de `esPersonal()`.
 *
 * ESE PUERTO NACIO AQUI COMO `PerfilClinicoPort` Y YA NO VIVE EN ESTE MODULO.
 * Se declaro local, Presupuestos lo duplico a sabiendas, y el catalogo de Tipos
 * de Tratamiento fue el TERCER consumidor — la condicion de cierre que ambas
 * copias dejaron escrita. Con tres, la duplicacion dejaba de ser prudencia y
 * pasaba a ser deuda. Lo que NO se movio es `DoctorSinPerfilError`: el mensaje
 * accionable es distinto en cada dominio, asi que se comparte la pregunta, no la
 * respuesta.
 *
 * Tampoco importa AuthModule. El RELOJ lo provee aqui mismo desde el
 * 2026-10-09: lo pide el cerrojo de 24 horas de las anotaciones de odontograma.
 * El cifrador depende de ConfigService, que es global por ConfigModule.forRoot.
 *
 * AesGcmCifrador vive en este modulo y no en `shared/`, siguiendo el criterio ya
 * fijado con el RELOJ: se mueve a compartido cuando un segundo modulo lo pida.
 * Presupuestos y el ledger financiero no manejan datos de salud.
 */
@Module({
  controllers: [
    FichasClinicasController,
    OdontogramasController,
    DocumentacionClinicaController,
  ],
  providers: [
    RegistrarFichaClinicaUseCase,
    ObtenerFichaClinicaUseCase,
    ListarHistorialClinicoUseCase,
    RegistrarEstadoPiezaUseCase,
    ConsultarOdontogramaUseCase,
    /*
      Documentacion clinica asistida (Modulo 6, funcion 2). Son DOS providers
      porque son dos casos de uso independientes, y esa independencia es
      estructural: el extractor no recibe el repositorio —no puede escribir— y el
      confirmador no recibe el LLM_PORT —no puede llamar al modelo—. Ninguno de
      los dos puede hacer lo que hace el otro, aunque alguien lo intente.

      No hace falta importar IaModule: es @Global, como AuditoriaModule.
    */
    ExtraerDocumentacionClinicaUseCase,
    ConfirmarDocumentacionClinicaUseCase,
    /*
      Dictado por voz: el paso anterior a la extraccion. Tampoco recibe el
      repositorio —no puede escribir— y usa TRANSCRIPTOR_PORT, no LLM_PORT, por
      lo razonado en la cabecera de ese puerto.
    */
    TranscribirDictadoUseCase,
    PrismaService,
    CsrfGuard,
    { provide: FICHA_CLINICA_REPOSITORY, useClass: PrismaFichaClinicaRepository },
    { provide: PERFIL_DOCTOR_REPOSITORY, useClass: PrismaPerfilDoctorRepository },
    { provide: CIFRADOR, useClass: AesGcmCifrador },
    { provide: RELOJ, useClass: RelojSistema },
  ],
})
export class FichasClinicasModule {}
