/**
 * Extiende `expect` con los matchers de Testing Library
 * (`toBeInTheDocument`, `toHaveAccessibleName`, ...).
 *
 * Vive en un archivo propio y no dentro de `jest.config.ts` porque
 * `setupFilesAfterEnv` corre DESPUES de instalar el entorno de pruebas, que es
 * cuando `document` ya existe. Importarlo desde la configuracion se ejecutaria
 * antes y fallaria.
 */
import '@testing-library/jest-dom';
