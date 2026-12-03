import type { ImporteDecimal } from '@/types/api';

/**
 * Validacion del formulario del catalogo, en el cliente.
 *
 * ESTO NO ES LA VALIDACION DEL SISTEMA, y conviene decirlo antes que nada. La
 * autoridad es el backend: los value objects `NombreTratamiento`,
 * `DuracionTratamiento` y `Dinero` vuelven a comprobarlo todo, y un cliente
 * manipulado no puede saltarselos. Lo de aqui existe para que el usuario se
 * entere del problema mientras escribe, en su idioma y junto al campo, en vez de
 * enviarlo y recibir un 400.
 *
 * Los limites se copian del backend (commit `c9cb15c`) y por tanto pueden
 * divergir si alli cambian. Se eligio copiarlos —en vez de no validar nada en el
 * cliente— porque el coste de divergir es un mensaje de mas o de menos, y el
 * beneficio es no mandar al servidor lo que ya se sabe invalido. Si divergen,
 * gana el backend: su error se muestra tal cual.
 */

export const NOMBRE_LONGITUD_MINIMA = 3;
export const NOMBRE_LONGITUD_MAXIMA = 150;
export const DURACION_MINIMA_MINUTOS = 5;
export const DURACION_MAXIMA_MINUTOS = 480;
/** Tope de la descripcion: el de la columna (`VARCHAR(1000)`). */
export const DESCRIPCION_MAXIMA = 1000;

/**
 * El mismo patron que exige el DTO del backend.
 *
 * Sin ceros a la izquierda, punto como separador y dos decimales como maximo.
 * Rechaza "150,00" (coma), "1e5" (notacion cientifica) y "0150.00", que son
 * justo las tres formas en que un importe llega mal desde un formulario.
 */
export const PATRON_IMPORTE = /^(0|[1-9]\d*)(\.\d{1,2})?$/u;

export interface ErroresDelFormulario {
  readonly nombre?: string;
  readonly precioBase?: string;
  readonly duracionMinutos?: string;
  readonly descripcion?: string;
}

export interface ValoresDelFormulario {
  readonly nombre: string;
  readonly precioBase: ImporteDecimal;
  readonly duracionMinutos: string;
  /** Opcional en el tipo: los formularios antiguos no la tenian. */
  readonly descripcion?: string;
}

/**
 * Valida los tres campos y devuelve un error por campo, no una lista suelta.
 *
 * La forma importa para la accesibilidad: cada mensaje se asocia a SU campo con
 * `aria-describedby`, de modo que un lector de pantalla lo anuncia al enfocarlo.
 * Una lista general de errores arriba obliga a quien no ve la pantalla a
 * recordar cual era cual.
 */
export function validarTratamiento(
  valores: ValoresDelFormulario,
): ErroresDelFormulario {
  const errores: {
    nombre?: string;
    precioBase?: string;
    duracionMinutos?: string;
    descripcion?: string;
  } = {};

  // Se valida el nombre YA NORMALIZADO, igual que hace el value object: "  a  "
  // pasaria un largo minimo ingenuo y el backend lo rechazaria igualmente.
  const nombre = valores.nombre.trim().replace(/\s+/gu, ' ');
  if (nombre.length < NOMBRE_LONGITUD_MINIMA) {
    errores.nombre = `El nombre debe tener al menos ${NOMBRE_LONGITUD_MINIMA} caracteres.`;
  } else if (nombre.length > NOMBRE_LONGITUD_MAXIMA) {
    errores.nombre = `El nombre no puede superar ${NOMBRE_LONGITUD_MAXIMA} caracteres.`;
  }

  if (!PATRON_IMPORTE.test(valores.precioBase.trim())) {
    errores.precioBase =
      'Escriba el importe con punto y dos decimales como maximo, por ejemplo 150.00.';
  }

  const duracion = Number(valores.duracionMinutos);
  if (!Number.isInteger(duracion)) {
    errores.duracionMinutos = 'La duracion debe ser un numero entero de minutos.';
  } else if (duracion < DURACION_MINIMA_MINUTOS) {
    errores.duracionMinutos = `La duracion no puede ser menor que ${DURACION_MINIMA_MINUTOS} minutos.`;
  } else if (duracion > DURACION_MAXIMA_MINUTOS) {
    errores.duracionMinutos = `La duracion no puede superar ${DURACION_MAXIMA_MINUTOS} minutos (una jornada).`;
  }

  if ((valores.descripcion ?? '').trim().length > DESCRIPCION_MAXIMA) {
    errores.descripcion = `La descripcion no puede superar ${DESCRIPCION_MAXIMA} caracteres.`;
  }

  return errores;
}

export const hayErrores = (errores: ErroresDelFormulario): boolean =>
  Object.values(errores).some((mensaje) => mensaje !== undefined);

/** Normaliza el nombre igual que el value object del backend, antes de enviarlo. */
export const normalizarNombre = (nombre: string): string =>
  nombre.trim().replace(/\s+/gu, ' ');
