import { PERFIL_PACIENTE_REPOSITORY } from '../../shared/domain/ports/perfil-paciente.port';
import { PrismaPerfilPacienteRepository } from '../../shared/infrastructure/persistence/prisma-perfil-paciente.repository';
import { PERFIL_DOCTOR_REPOSITORY } from '../../shared/domain/ports/perfil-doctor.port';
import { PrismaPerfilDoctorRepository } from '../../shared/infrastructure/persistence/prisma-perfil-doctor.repository';
import { Module } from '@nestjs/common';
import { CifradoClinicoModule } from '../../shared/infrastructure/cifrado-clinico.module';

import { RELOJ } from '../../shared/domain/ports/reloj.port';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { RelojSistema } from '../../shared/infrastructure/services/reloj-sistema.service';
import { CsrfGuard } from '../../shared/presentation/guards/csrf.guard';
import { AgendarCitaUseCase } from './application/use-cases/agendar-cita.use-case';
import { CalcularRiesgoInasistenciaUseCase } from './application/use-cases/calcular-riesgo-inasistencia.use-case';
import { ConfirmarPagoDeReservaUseCase } from './application/use-cases/confirmar-pago-de-reserva.use-case';
import { DeclararPagoDeReservaUseCase } from './application/use-cases/declarar-pago-de-reserva.use-case';
import { ExpirarReservasVencidasUseCase } from './application/use-cases/expirar-reservas-vencidas.use-case';
import { CambiarEstadoCitaUseCase } from './application/use-cases/cambiar-estado-cita.use-case';
import { ListarCitasUseCase } from './application/use-cases/listar-citas.use-case';
import { ObtenerCitaUseCase } from './application/use-cases/obtener-cita.use-case';
import { VistaClinicaDeCitas } from './application/vista-clinica-de-citas';
import { CITA_REPOSITORY } from './domain/ports/cita.repository.port';
import { CONFIRMACION_DE_PAGO_REPOSITORY } from './domain/ports/confirmacion-de-pago.port';
import { PRECIO_DE_TRATAMIENTO_PORT } from './domain/ports/precio-de-tratamiento.port';
import { TRIAJE_DE_CITA_PORT } from './domain/ports/triaje-de-cita.port';
import { PrismaCitaRepository } from './infrastructure/persistence/prisma-cita.repository';
import { PrismaConfirmacionDePagoRepository } from './infrastructure/persistence/prisma-confirmacion-de-pago.repository';
import { PrismaPrecioDeTratamientoRepository } from './infrastructure/persistence/prisma-precio-de-tratamiento.repository';
import { PrismaTriajeDeCitaRepository } from './infrastructure/persistence/prisma-triaje-de-cita.repository';
import { BarridoDeReservasScheduler } from './infrastructure/scheduling/barrido-de-reservas.scheduler';
import { CitasController } from './presentation/controllers/citas.controller';
import { AgendamientoPresencialService } from './application/agendamiento-presencial.service';
import { FichasConfirmadasDeCitas } from './application/fichas-confirmadas-de-citas';
import { FICHA_CONFIRMACION_PORT } from './domain/ports/ficha-confirmacion.port';
import { PrismaFichaConfirmacionRepository } from './infrastructure/persistence/prisma-ficha-confirmacion.repository';

/**
 * Modulo de Citas.
 *
 * No importa AuthModule ni PacientesModule ni DoctoresModule: ningun caso de
 * uso necesita el RELOJ ni consulta otros agregados. Las claves foraneas hacia
 * pacientes, doctores y tipos de tratamiento las valida PostgreSQL, y el
 * adaptador traduce el 23503 a ReferenciaDeCitaNoEncontradaError.
 *
 * Mantenerlo desacoplado tiene un coste anotado: un PACIENTE no puede consultar
 * sus propias citas, porque resolver su usuarioId hasta su pacienteId exigiria
 * el repositorio de Pacientes. Ese acoplamiento merece decidirse aparte.
 */
@Module({
  imports: [CifradoClinicoModule],
  controllers: [CitasController],
  providers: [
    AgendamientoPresencialService,
    AgendarCitaUseCase,
    CalcularRiesgoInasistenciaUseCase,
    ObtenerCitaUseCase,
    ListarCitasUseCase,
    CambiarEstadoCitaUseCase,
    ExpirarReservasVencidasUseCase,
    ConfirmarPagoDeReservaUseCase,
    DeclararPagoDeReservaUseCase,
    VistaClinicaDeCitas,
    FichasConfirmadasDeCitas,
    {
      provide: FICHA_CONFIRMACION_PORT,
      useClass: PrismaFichaConfirmacionRepository,
    },
    /*
      EL PLANIFICADOR DEL BARRIDO (RN-05).

      Se declara como provider y no se inyecta en nadie: `@Cron` lo registra en el
      arranque por reflexion. Es un adaptador de ENTRADA, como el controlador, solo
      que su estimulo es el paso del tiempo en vez de una peticion HTTP.

      Si faltara aqui, nada fallaria al compilar ni al arrancar: simplemente las
      reservas no expirarian nunca y `RESERVADA` volveria a ser un estado terminal
      de hecho. Por eso una prueba E2E invoca el caso de uso directamente en vez de
      esperar al cron — un cron que no esta registrado no se distingue de uno que
      todavia no ha saltado.
    */
    BarridoDeReservasScheduler,
    PrismaService,
    CsrfGuard,
    { provide: CITA_REPOSITORY, useClass: PrismaCitaRepository },
    /*
      LAS TRES ESCRITURAS DE LA CONFIRMACION DE PAGO, EN UN SOLO ADAPTADOR.

      Registra la clave de idempotencia, asienta el adelanto y avanza el estado
      dentro de una unica transaccion. Es un solo provider y no tres porque la
      garantia de RN-07 es que ocurran JUNTAS: tres adaptadores serian tres
      transacciones, y una caida entre la primera y la segunda dejaria la clave
      escrita sin cobro. El razonamiento completo esta en el puerto.
    */
    {
      provide: CONFIRMACION_DE_PAGO_REPOSITORY,
      useClass: PrismaConfirmacionDePagoRepository,
    },
    /*
      El precio base del tratamiento, del que sale el 30% de RN-06.

      UN PUERTO Y NO `TiposTratamientoModule` importado: lo que se acopla es una
      pregunta —«cuanto cuesta esto»—, no un modulo con sus casos de uso y su
      controlador. Misma doctrina que PerfilPacientePort arriba.
    */
    {
      provide: PRECIO_DE_TRATAMIENTO_PORT,
      useClass: PrismaPrecioDeTratamientoRepository,
    },
    /*
      El RELOJ, que este modulo no necesitaba antes de la fase 4.

      Lo usan dos cosas nuevas: el calculo de la retencion al reservar y el barrido
      que la expira. Las dos comparan contra "ahora", y detras de un puerto para que
      las pruebas puedan fijar ese instante en vez de depender de la hora real.
    */
    { provide: RELOJ, useClass: RelojSistema },
    /*
      La titularidad y el resumen del triaje vinculado a una cita. Un puerto y no
      `TriajeModule`: se acoplan dos preguntas, no un modulo.
    */
    { provide: TRIAJE_DE_CITA_PORT, useClass: PrismaTriajeDeCitaRepository },
    /*
      El perfil de doctor del ODONTOLOGO que consulta, para que vea el triaje solo
      de SUS citas. Ver `VistaClinicaDeCitas`.
    */
    {
      provide: PERFIL_DOCTOR_REPOSITORY,
      useClass: PrismaPerfilDoctorRepository,
    },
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
export class CitasModule {}
