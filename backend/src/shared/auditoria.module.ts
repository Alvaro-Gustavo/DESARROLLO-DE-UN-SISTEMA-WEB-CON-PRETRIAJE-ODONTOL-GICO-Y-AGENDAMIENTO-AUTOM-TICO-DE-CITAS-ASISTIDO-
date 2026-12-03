import { Global, Module } from '@nestjs/common';

import { AUDITORIA_PORT } from './domain/ports/auditoria.port';
import { PrismaAuditoriaRepository } from './infrastructure/persistence/prisma-auditoria.repository';
import { PrismaService } from './infrastructure/prisma/prisma.service';

/**
 * Modulo de auditoria.
 *
 * ES `@Global()` Y ESO AQUI NO ES PEREZA
 *
 * El criterio habitual —importar explicitamente en cada modulo que lo use— falla
 * en este caso concreto: `AllExceptionsFilter` se registra como `APP_FILTER` en
 * el AppModule y es quien audita los 5xx, los 403 y los fallos de autenticacion.
 * Un filtro global no pertenece a ningun modulo de negocio, asi que no hay
 * ningun `imports:` donde declarar la dependencia.
 *
 * La alternativa seria importar AuditoriaModule en los nueve modulos existentes
 * para cubrir a un consumidor que no esta en ninguno. `@Global()` describe mejor
 * lo que esto es: una capacidad transversal, como el logger.
 *
 * `PrismaService` se declara aqui de nuevo siguiendo la convencion ya establecida
 * en el resto de modulos, que lo listan en sus propios `providers`.
 */
@Global()
@Module({
  providers: [
    PrismaService,
    { provide: AUDITORIA_PORT, useClass: PrismaAuditoriaRepository },
  ],
  exports: [AUDITORIA_PORT],
})
export class AuditoriaModule {}
