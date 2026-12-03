import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import { validarEntorno } from './config/env.validation';
import { AuthModule } from './modules/auth/auth.module';
import { JwtAuthGuard } from './modules/auth/presentation/guards/jwt-auth.guard';
import { RolesGuard } from './modules/auth/presentation/guards/roles.guard';
import { CitasModule } from './modules/citas/citas.module';
import { ConfiguracionModule } from './modules/configuracion/configuracion.module';
import { DisponibilidadModule } from './modules/disponibilidad/disponibilidad.module';
import { DoctoresModule } from './modules/doctores/doctores.module';
import { FichasClinicasModule } from './modules/fichas-clinicas/fichas-clinicas.module';
import { HorariosModule } from './modules/horarios/horarios.module';
import { IaModule } from './modules/ia/ia.module';
import { NotificacionesModule } from './modules/notificaciones/notificaciones.module';
import { PacientesModule } from './modules/pacientes/pacientes.module';
import { PresupuestosModule } from './modules/presupuestos/presupuestos.module';
import { RecepcionistasModule } from './modules/recepcionistas/recepcionistas.module';
import { ReprogramacionesModule } from './modules/reprogramaciones/reprogramaciones.module';
import { ServiciosPortalModule } from './modules/servicios-portal/servicios-portal.module';
import { TiposTratamientoModule } from './modules/tipos-tratamiento/tipos-tratamiento.module';
import { TransaccionesModule } from './modules/transacciones/transacciones.module';
import { TriajeModule } from './modules/triaje/triaje.module';
import { AuditoriaModule } from './shared/auditoria.module';
import { AllExceptionsFilter } from './shared/presentation/filters/all-exceptions.filter';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Valida al arrancar: si falta una variable, el proceso no llega a escuchar.
      validate: validarEntorno,
    }),
    // Limite global de fondo. El login lo aprieta a 5/min con @Throttle.
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    /*
      PLANIFICADOR EN PROCESO (RN-05).

      Lo necesita un solo trabajo hoy: el barrido que expira las reservas sin pago
      y devuelve su franja a la oferta. Sin el, `RESERVADA` es un estado terminal
      de hecho y el hueco queda bloqueado para siempre.

      EN PROCESO Y SIN COORDINACION, que es defendible porque el barrido es
      idempotente: filtra por `estado = 'RESERVADA'` dentro de la misma sentencia,
      asi que dos instancias ejecutandolo a la vez no se estorban. Un planificador
      externo —Redis, un cron del sistema, una cola— seria mas infraestructura para
      una garantia que esta operacion ya tiene por construccion. Si algun dia
      hubiera trabajos NO idempotentes, esa decision habria que revisarla.

      Se registra aqui y no en CitasModule porque `forRoot` es de ambito global:
      declararlo en un modulo de negocio ataria el planificador del sistema entero
      al ciclo de vida de la agenda.
    */
    ScheduleModule.forRoot(),
    /*
      BUS DE EVENTOS EN PROCESO (2026-10-12). Lo usa la campanita: el modulo de
      notificaciones emite `notificacion.creada` y el canal SSE lo reparte a las
      conexiones abiertas. En proceso por la misma razon que el planificador: hoy
      hay una sola instancia (ver CanalDeAvisosEnVivo para el limite).
    */
    EventEmitterModule.forRoot(),
    // Va antes que cualquier modulo de negocio y es @Global: AllExceptionsFilter
    // se registra abajo como APP_FILTER y necesita AUDITORIA_PORT resuelto.
    AuditoriaModule,
    // Infraestructura de IA compartida: un unico gateway al modelo y un unico
    // sanitizador de PII. @Global, como AuditoriaModule, porque la consumen
    // modulos de dominios distintos.
    IaModule,
    // Correos transaccionales: @Global, lo consumen citas y reprogramaciones por
    // NOTIFICADOR_PORT. Va antes que ellos por la misma razon que la auditoria.
    NotificacionesModule,
    AuthModule,
    PacientesModule,
    DoctoresModule,
    RecepcionistasModule,
    // Va ANTES de Citas y Presupuestos a proposito, aunque Nest no exija orden:
    // el catalogo es el cimiento al que apuntan `citas.tipo_tratamiento_id` y
    // `presupuesto_items.tipo_tratamiento_id`. Leerlo primero refleja la
    // direccion real de las dependencias del esquema.
    TiposTratamientoModule,
    // Antes de Citas: la jornada laboral es el cimiento de la agenda. Sin ella
    // no hay huecos que ofertar, y la rejilla de disponibilidad —que llega
    // despues— la lee para generarlos.
    HorariosModule,
    CitasModule,
    // Despues de Horarios y Citas porque cruza los dos: la jornada y las
    // excepciones de uno, los tramos tomados del otro. No importa ninguno de los
    // dos modulos — consume un puerto de cada uno —, asi que el orden aqui es
    // documental, no funcional.
    DisponibilidadModule,
    FichasClinicasModule,
    PresupuestosModule,
    TransaccionesModule,
    // Modulo 6, funcion 1. Va al final: consume Citas y el gateway de IA.
    TriajeModule,
    /*
      El gestor de contenidos del portal. Va al final porque no depende de nada:
      su tabla no tiene una sola clave foranea, asi que el orden aqui es
      puramente documental.
    */
    ReprogramacionesModule,
    ServiciosPortalModule,
    // El QR de cobro del adelanto. Reutiliza el almacen y el middleware de
    // `/uploads` del portal; no tiene claves foraneas.
    ConfiguracionModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },

    // El ORDEN de estos tres importa: Nest ejecuta los guards globales en el
    // orden en que se declaran.
    //
    //   1. Throttler  — frena el abuso antes de gastar CPU en verificar firmas.
    //   2. JwtAuthGuard — resuelve la identidad y la adjunta a la peticion.
    //   3. RolesGuard — decide si esa identidad puede pasar.
    //
    // Invertir 2 y 3 dejaria a RolesGuard sin `peticion.usuario`, y como sin
    // identidad no encuentra rol que comparar, acabaria dejando pasar todo.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
