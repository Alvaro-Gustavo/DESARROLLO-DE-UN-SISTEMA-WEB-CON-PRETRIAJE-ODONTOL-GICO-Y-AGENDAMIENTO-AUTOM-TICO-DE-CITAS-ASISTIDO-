import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { resolve } from 'node:path';

/**
 * `globalTeardown` de la suite E2E: vacia `auditoria_logs` al terminar.
 *
 * POR QUE HACE FALTA ALGO ASI, Y POR QUE NO VALE UN `deleteMany` NORMAL
 *
 * Desde `20260918120000_auditoria_append_only` la tabla es un ledger inmutable:
 * un trigger rechaza DELETE y TRUNCATE con SQLSTATE 23001. Eso es lo correcto en
 * produccion y un problema en pruebas, porque cada 403 y cada login fallido de
 * las suites —hay 111 aserciones de 403 repartidas por los diez ficheros— deja
 * una fila que despues no se puede retirar. Sin esto, el criterio de "residuo
 * estrictamente cero" deja de ser comprobable para esta tabla.
 *
 * Se aplica el MISMO patron que ya usan `transacciones.e2e-spec.ts` y
 * `fichas-clinicas.e2e-spec.ts` con sus ledgers: desactivar el trigger, limpiar,
 * y volver a activarlo en un `finally`. Lo del `finally` no es cosmetica — dejar
 * la tabla sin trigger convertiria cualquier prueba futura de la inmutabilidad
 * en un falso verde.
 *
 * Va en `globalTeardown` y no en el `afterAll` de cada suite porque las filas con
 * `usuario_id = NULL` —login fallido, CSRF ausente— no son atribuibles a ninguna
 * suite concreta: no hay forma de que cada una limpie solo lo suyo.
 */
export default async function purgarAuditoria(): Promise<void> {
  config({ path: resolve(__dirname, '..', '.env.test'), override: true });

  /*
    Mismo cinturon de seguridad que `cargar-entorno-test.ts`, y aqui pesa aun
    mas: `globalTeardown` NO pasa por `setupFiles`, asi que la comprobacion de
    aquel fichero no protege a este. Sin esta guarda, un `.env.test` mal
    apuntado borraria el rastro de auditoria de la base equivocada — y en
    produccion eso es destruir evidencia, no limpiar datos de prueba.
  */
  const url = process.env.DATABASE_URL ?? '';
  if (!/\/duodent_test(\?|$)/.test(url)) {
    throw new Error(
      'ABORTADO: DATABASE_URL no apunta a duodent_test. Este teardown vacia ' +
        'auditoria_logs; revise .env.test antes de continuar.',
    );
  }

  const prisma = new PrismaClient();
  try {
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "auditoria_logs" DISABLE TRIGGER USER',
    );
    try {
      await prisma.auditoriaLog.deleteMany({});
    } finally {
      // Siempre, incluso si el borrado falla: una tabla de pruebas sin su
      // trigger daria por buena una inmutabilidad que ya no existe.
      await prisma.$executeRawUnsafe(
        'ALTER TABLE "auditoria_logs" ENABLE TRIGGER USER',
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}
