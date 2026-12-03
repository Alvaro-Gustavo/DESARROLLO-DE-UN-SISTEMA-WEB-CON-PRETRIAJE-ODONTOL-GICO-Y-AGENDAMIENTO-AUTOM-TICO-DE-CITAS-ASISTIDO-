import type { Config } from 'jest';
import nextJest from 'next/jest.js';

/**
 * Configuracion de pruebas del cliente.
 *
 * PRIMERA SUITE DEL FRONTEND, anadida el 2026-09-25. Hasta hoy el proyecto tenia
 * 47 componentes, 15 paginas y **cero pruebas** — la deuda mas antigua y la que
 * mas habia crecido, con aritmetica monetaria en `BigInt`, reversion optimista y
 * construccion condicional de cuerpos PATCH sin una sola comprobacion.
 *
 * Se usa `next/jest` y no una configuracion propia porque resuelve por si solo
 * el transformador SWC, los alias de `tsconfig`, el mockeo de hojas de estilo y
 * de `next/font`, y la carga de `.env`. Montar eso a mano es la clase de trabajo
 * que se desincroniza en cuanto Next cambia de version.
 */
const crearConfiguracion = nextJest({
  // Desde aqui `next/jest` localiza next.config.ts y los .env del proyecto.
  dir: './',
});

const configuracion: Config = {
  coverageProvider: 'v8',
  /*
    jsdom aunque esta primera tanda sean funciones puras: es lo que permite que
    la siguiente prueba —la de un componente— no tenga que cambiar la
    configuracion para entrar.
  */
  testEnvironment: 'jsdom',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  /*
    Solo `src`. Sin esto, Jest recorreria tambien `.next/` y los artefactos de
    build, que contienen codigo generado con nombres parecidos a los de prueba.
  */
  testPathIgnorePatterns: ['<rootDir>/.next/', '<rootDir>/node_modules/'],
};

// Se exporta asi para que next/jest pueda cargar la configuracion asincrona.
export default crearConfiguracion(configuracion);
