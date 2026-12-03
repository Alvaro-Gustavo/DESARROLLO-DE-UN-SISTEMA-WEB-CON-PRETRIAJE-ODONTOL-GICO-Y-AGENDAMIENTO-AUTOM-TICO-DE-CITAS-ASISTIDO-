import {
  ConflictoDeEstadoError,
  DomainError,
  OperacionNoPermitidaError,
  RecursoNoEncontradoError,
} from '../../../../shared/domain/errors/domain.error';

/**
 * Errores de dominio del modulo Auth. TypeScript puro: sin Nest, sin Prisma,
 * sin HTTP.
 *
 * El dominio no sabe que existe el codigo 401. La capa de presentacion es la
 * que traduce cada error a su respuesta HTTP.
 *
 * DomainError y ValorInvalidoError ya no se declaran aqui: viven en
 * shared/domain/errors para que los catorce modulos compartan UNA jerarquia y
 * el `instanceof` de AllExceptionsFilter los reconozca a todos. Se reexportan
 * para no obligar a cambiar los imports existentes.
 */
export {
  DomainError,
  ValorInvalidoError,
} from '../../../../shared/domain/errors/domain.error';

/**
 * Credenciales invalidas.
 *
 * Deliberadamente NO distingue entre "el email no existe" y "la contrasena es
 * incorrecta". Distinguirlos permite enumerar usuarios registrados (ASVS
 * V3.2.3): un atacante prueba emails y deduce cuales existen por el mensaje.
 */
export class CredencialesInvalidasError extends DomainError {
  constructor() {
    super('Credenciales invalidas');
  }
}

/** La cuenta esta desactivada por un administrador. */
export class CuentaInactivaError extends DomainError {
  constructor() {
    super('La cuenta esta inactiva');
  }
}

/** Bloqueo temporal por intentos fallidos consecutivos. */
export class CuentaBloqueadaError extends DomainError {
  constructor(public readonly bloqueadoHasta: Date) {
    super('La cuenta esta bloqueada temporalmente');
  }
}

/**
 * Refresh token inexistente, expirado, revocado o malformado.
 *
 * Igual que CredencialesInvalidasError, es deliberadamente unico para las
 * cuatro causas. Distinguirlas le diria al atacante si el token que probo
 * existio alguna vez, si caduco o si fue revocado — informacion que ayuda a
 * afinar el ataque y que el cliente legitimo no necesita: su reaccion es la
 * misma en todos los casos, volver a autenticarse.
 */
export class TokenInvalidoError extends DomainError {
  constructor() {
    super('Token invalido, expirado o revocado');
  }
}


/**
 * La credencial del proveedor externo no supero la verificacion.
 *
 * Cubre las cuatro causas —firma invalida, expirada, destinatario equivocado o
 * malformada— con un unico error, por el mismo motivo que `TokenInvalidoError`:
 * distinguirlas le diria a quien sondea el endpoint que parte de su token falso
 * acerto, y el cliente legitimo reacciona igual en todos los casos.
 */
export class IdentidadFederadaInvalidaError extends DomainError {
  constructor() {
    super('No se pudo verificar la identidad con el proveedor externo');
  }
}

/**
 * El proveedor no garantiza que el titular controle ese correo.
 *
 * SE RECHAZA AUNQUE EL TOKEN SEA AUTENTICO. Un token legitimamente firmado
 * puede declarar un correo que su titular nunca demostro poseer; aceptarlo
 * convertiria "conocer la direccion de alguien" en "poder entrar como esa
 * persona", que es precisamente la suplantacion que la federacion debe impedir.
 */
export class CorreoFederadoNoVerificadoError extends DomainError {
  constructor() {
    super(
      'El proveedor externo no confirma que ese correo pertenezca a quien lo presenta',
    );
  }
}


/**
 * El codigo del segundo factor no es valido: ni un TOTP vigente ni un codigo de
 * recuperacion sin usar. Tambien cubre un TOTP correcto que ya se uso (replay).
 * Un mensaje unico para todo, por la misma razon que las credenciales.
 */
export class CodigoMfaInvalidoError extends DomainError {
  constructor() {
    super('Codigo de verificacion invalido');
  }
}

/** Se intento dar de alta el MFA en una cuenta que ya lo tiene activo. */
export class MfaYaActivoError extends ConflictoDeEstadoError {
  constructor() {
    super('La verificacion en dos pasos ya esta activa en esta cuenta');
  }
}

/** Se confirmo un alta de MFA que nunca se inicio (no hay secreto pendiente). */
export class MfaNoIniciadoError extends ConflictoDeEstadoError {
  constructor() {
    super('No hay un alta de verificacion en dos pasos en curso');
  }
}

/**
 * El acceso con Google es SOLO para pacientes.
 *
 * El personal entra con contrasena y, si lo activo, segundo factor. Google no
 * pasa por ese segundo factor, asi que dejar entrar al personal por ahi seria
 * una puerta trasera al MFA. Por eso se rechaza AUNQUE la cuenta exista y el
 * correo este verificado.
 */
export class AccesoFederadoSoloPacientesError extends OperacionNoPermitidaError {
  constructor() {
    super(
      'El acceso con Google es solo para pacientes. El personal debe entrar con su contrasena.',
    );
  }
}

/** La sesion no existe o no pertenece al usuario indicado. */
export class SesionNoEncontradaError extends RecursoNoEncontradoError {
  constructor() {
    super('Sesion no encontrada');
  }
}
