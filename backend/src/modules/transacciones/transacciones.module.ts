import { Module } from '@nestjs/common';

import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';
import { CsrfGuard } from '../../shared/presentation/guards/csrf.guard';
import { EstadoDeCuentaUseCases } from './application/use-cases/estado-de-cuenta.use-cases';
import { ListarTransaccionesUseCase } from './application/use-cases/listar-transacciones.use-case';
import { ObtenerTransaccionUseCase } from './application/use-cases/obtener-transaccion.use-case';
import { RegistrarAjusteUseCase } from './application/use-cases/registrar-ajuste.use-case';
import { RegistrarMovimientoUseCase } from './application/use-cases/registrar-movimiento.use-case';
import { ESTADO_DE_CUENTA_PORT } from './domain/ports/estado-de-cuenta.port';
import { TRANSACCION_FINANCIERA_REPOSITORY } from './domain/ports/transaccion-financiera.repository.port';
import { PrismaEstadoDeCuentaRepository } from './infrastructure/persistence/prisma-estado-de-cuenta.repository';
import { PrismaTransaccionFinancieraRepository } from './infrastructure/persistence/prisma-transaccion-financiera.repository';
import { EstadoDeCuentaController } from './presentation/controllers/estado-de-cuenta.controller';
import { TransaccionesController } from './presentation/controllers/transacciones.controller';

/**
 * Modulo del ledger financiero.
 *
 * NO PROVEE EL RELOJ, a diferencia de Presupuestos, Citas y Fichas Clinicas.
 * Ninguna regla de este modulo depende de la hora: un asiento no caduca, no
 * cambia de estado y no se compara con `ahora`. La marca de tiempo la pone el
 * DEFAULT `now()` de la columna, es decir, el motor — que en un ledger probatorio
 * es mejor sitio que el reloj del proceso que escribe.
 *
 * NO IMPORTA NINGUN OTRO MODULO, y aqui ni siquiera hace falta el puerto propio
 * que declararon Fichas Clinicas y Presupuestos para resolver el perfil de
 * doctor: `transacciones_financieras.registrado_por` referencia `usuarios`
 * directamente, no `doctores`. El asiento lo firma quien lo teclea, sea del rol
 * que sea, asi que el `usuarioId` del token vale tal cual.
 *
 * Por eso este modulo NO es el tercer consumidor que cerraria la deuda del
 * puerto `usuarioId -> doctorId`: sigue habiendo dos, y la duplicacion entre
 * Fichas Clinicas y Presupuestos continua abierta.
 */
@Module({
  controllers: [TransaccionesController, EstadoDeCuentaController],
  providers: [
    RegistrarMovimientoUseCase,
    RegistrarAjusteUseCase,
    ObtenerTransaccionUseCase,
    ListarTransaccionesUseCase,
    EstadoDeCuentaUseCases,
    PrismaService,
    CsrfGuard,
    {
      provide: TRANSACCION_FINANCIERA_REPOSITORY,
      useClass: PrismaTransaccionFinancieraRepository,
    },
    /*
      Estado de cuenta (2026-10-11): lectura propia, de forma cerrada y sin
      ninguna tabla clinica. Ver estado-de-cuenta.port.ts.
    */
    {
      provide: ESTADO_DE_CUENTA_PORT,
      useClass: PrismaEstadoDeCuentaRepository,
    },
  ],
})
export class TransaccionesModule {}
