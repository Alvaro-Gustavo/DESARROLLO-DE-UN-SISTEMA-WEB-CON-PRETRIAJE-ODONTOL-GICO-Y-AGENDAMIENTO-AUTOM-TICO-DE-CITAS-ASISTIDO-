/**
 * Validacion del formulario del padron, en el cliente.
 *
 * ESTO NO ES LA VALIDACION DEL SISTEMA. La autoridad es el backend: el DTO
 * rechaza en el borde HTTP y los value objects vuelven a comprobarlo en el
 * dominio, asi que un cliente manipulado no se salta nada. Lo de aqui existe
 * para que el usuario se entere del problema mientras escribe, junto al campo,
 * en vez de enviarlo y recibir un 400 generico.
 *
 * Los limites se copian del backend (`CrearPacienteDto`, commit `ce433d9`). Si
 * divergen, gana el backend: su error se muestra tal cual.
 */

export const NOMBRE_LONGITUD_MINIMA = 2;
export const NOMBRE_LONGITUD_MAXIMA = 200;
export const TELEFONO_LONGITUD_MAXIMA = 20;

/**
 * UUID version 4, que es lo que exige `@IsUUID('4')` en el backend.
 *
 * NO ES UN DETALLE COSMETICO. La base de desarrollo tiene datos sembrados con
 * identificadores que NO son v4, y el backend los rechaza con 400 en cualquier
 * peticion que los referencie. Validar la version aqui convierte ese 400
 * desconcertante en un mensaje que dice exactamente que pasa.
 *
 * El digito de version es el 13.º hexadecimal y debe ser `4`; el de variante es
 * el 17.º y debe estar en `89ab`.
 */
export const PATRON_UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/** `YYYY-MM-DD`, que es lo que espera `@IsISO8601({ strict: true })`. */
const PATRON_FECHA = /^\d{4}-\d{2}-\d{2}$/u;

export interface ErroresDelPaciente {
  readonly usuarioId?: string;
  readonly nombreCompleto?: string;
  readonly fechaNacimiento?: string;
  readonly telefonoContacto?: string;
}

export interface ValoresDelPaciente {
  readonly usuarioId: string;
  readonly nombreCompleto: string;
  readonly fechaNacimiento: string;
  readonly telefonoContacto: string;
}

/**
 * Comprueba que la fecha existe DE VERDAD, no solo que tiene la forma correcta.
 *
 * `new Date('2026-02-31')` no lanza: JavaScript desborda al 3 de marzo. Sin esta
 * comprobacion, un 31 de febrero pasaria el patron, pasaria el constructor, y
 * llegaria al backend convertido en otra fecha — que es peor que un rechazo,
 * porque nadie se entera. Se reconstruye la cadena desde el objeto y se comparan.
 */
function esFechaReal(texto: string): boolean {
  const fecha = new Date(`${texto}T00:00:00Z`);

  if (Number.isNaN(fecha.getTime())) {
    return false;
  }

  return fecha.toISOString().slice(0, 10) === texto;
}

/**
 * Valida los campos comunes a alta y edicion.
 *
 * `usuarioId` NO se valida aqui: la edicion no lo lleva —el backend no permite
 * reasignar una ficha a otra cuenta— asi que exigirlo en la ruta comun obligaria
 * a inventar un valor de relleno al editar.
 */
export function validarDatosDelPaciente(
  valores: Omit<ValoresDelPaciente, 'usuarioId'>,
  ahora: Date,
): ErroresDelPaciente {
  const errores: {
    nombreCompleto?: string;
    fechaNacimiento?: string;
    telefonoContacto?: string;
  } = {};

  const nombre = valores.nombreCompleto.trim();
  if (nombre.length < NOMBRE_LONGITUD_MINIMA) {
    errores.nombreCompleto = `El nombre debe tener al menos ${NOMBRE_LONGITUD_MINIMA} caracteres.`;
  } else if (nombre.length > NOMBRE_LONGITUD_MAXIMA) {
    errores.nombreCompleto = `El nombre no puede pasar de ${NOMBRE_LONGITUD_MAXIMA} caracteres.`;
  }

  const fecha = valores.fechaNacimiento.trim();
  if (fecha.length === 0) {
    errores.fechaNacimiento = 'Indique la fecha de nacimiento.';
  } else if (!PATRON_FECHA.test(fecha) || !esFechaReal(fecha)) {
    errores.fechaNacimiento =
      'Escriba una fecha real con el formato AAAA-MM-DD.';
  } else if (fecha > ahora.toISOString().slice(0, 10)) {
    /*
      El backend NO comprueba esto: `@IsISO8601` acepta cualquier fecha valida,
      incluida una del ano que viene. Se rechaza aqui porque una fecha de
      nacimiento futura produce una edad negativa que el sistema mostraria sin
      protestar, y porque el tecleo de un ano equivocado es el error mas comun de
      este formulario. Es la unica regla de este archivo que ANADE algo al
      backend en vez de replicarlo, y por eso queda anotada.
    */
    errores.fechaNacimiento =
      'La fecha de nacimiento no puede estar en el futuro.';
  }

  const telefono = valores.telefonoContacto.trim();
  if (telefono.length > TELEFONO_LONGITUD_MAXIMA) {
    errores.telefonoContacto = `El telefono no puede pasar de ${TELEFONO_LONGITUD_MAXIMA} caracteres.`;
  }

  return errores;
}

/** Valida el alta completa, que ademas exige la cuenta a la que colgar la ficha. */
export function validarAltaDePaciente(
  valores: ValoresDelPaciente,
  ahora: Date,
): ErroresDelPaciente {
  const errores: ErroresDelPaciente = validarDatosDelPaciente(valores, ahora);
  const usuarioId = valores.usuarioId.trim();

  if (usuarioId.length === 0) {
    return {
      ...errores,
      usuarioId: 'Indique la cuenta de usuario del paciente.',
    };
  }

  if (!PATRON_UUID_V4.test(usuarioId)) {
    return {
      ...errores,
      usuarioId:
        'No parece un identificador valido: debe ser un UUID version 4. El backend rechaza cualquier otro.',
    };
  }

  return errores;
}

export function hayErrores(errores: ErroresDelPaciente): boolean {
  return Object.values(errores).some((mensaje) => mensaje !== undefined);
}

/** Datos de mostrador: sin cuenta web, con teléfono de contacto obligatorio. */
export function validarPacientePresencial(
  valores: Omit<ValoresDelPaciente, 'usuarioId'>,
  ahora: Date,
): ErroresDelPaciente {
  const errores = { ...validarDatosDelPaciente(valores, ahora) };
  const telefono = valores.telefonoContacto.trim();
  const digitos = (telefono.match(/\d/gu) ?? []).length;
  if (!telefono) errores.telefonoContacto = 'Indique el teléfono / WhatsApp.';
  else if (!/^[+()\-\s\d]+$/u.test(telefono) || digitos < 7 || digitos > 15)
    errores.telefonoContacto =
      'Indique un teléfono de 7 a 15 dígitos; puede usar + - ( ).';
  if (valores.fechaNacimiento === ahora.toISOString().slice(0, 10))
    errores.fechaNacimiento = 'La fecha de nacimiento debe ser anterior a hoy.';
  return errores;
}
