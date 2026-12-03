import { config } from 'dotenv';
import { resolve } from 'node:path';

/**
 * Carga .env.test ANTES de que se importe AppModule.
 *
 * `override: true` es imprescindible: dotenv no pisa variables ya presentes en
 * process.env, y @nestjs/config tampoco. Sin el, si la terminal ya exporta un
 * DATABASE_URL —cosa que ha pasado en este proyecto— los tests escribirian en
 * la base de desarrollo en vez de en duodent_test, en silencio.
 */
config({ path: resolve(__dirname, '..', '.env.test'), override: true });

/**
 * Cinturon de seguridad. Si por lo que sea la URL no apunta a una base de
 * pruebas, se aborta la suite entera antes de tocar nada: estos tests borran
 * filas, y hacerlo contra duodent_dev destruiria datos de desarrollo.
 */
const url = process.env.DATABASE_URL ?? '';
if (!/\/duodent_test(\?|$)/.test(url)) {
  throw new Error(
    'ABORTADO: DATABASE_URL no apunta a duodent_test. Los tests E2E escriben ' +
      'y borran filas; revise .env.test antes de continuar.',
  );
}
