import { Email } from '../value-objects/email.vo';
import {
  CuentaBloqueadaError,
  CuentaInactivaError,
} from '../errors/auth.errors';

/**
 * Roles del sistema. Se declaran aqui, en el dominio, y NO se importan de
 * @prisma/client aunque Prisma genere un enum identico.
 *
 * Importar el enum de Prisma ataria el dominio al ORM: cambiar de persistencia
 * obligaria a tocar reglas de negocio. El mapeo entre ambos vive en el
 * repositorio de infraestructura, que es su sitio.
 */
export enum RolUsuario {
  SUPERADMIN = 'SUPERADMIN',
  RECEPCIONISTA = 'RECEPCIONISTA',
  ODONTOLOGO = 'ODONTOLOGO',
  PACIENTE = 'PACIENTE',
}

export interface UsuarioProps {
  readonly id: string;
  readonly email: Email;
  readonly passwordHash: string;
  readonly rol: RolUsuario;
  readonly activo: boolean;
  readonly mfaActivo: boolean;
  readonly intentosFallidos: number;
  readonly bloqueadoHasta: Date | null;
}

/**
 * Entidad de dominio Usuario.
 *
 * TypeScript puro: sin decoradores de Nest, sin tipos de Prisma, sin HTTP.
 * Contiene las reglas que deben cumplirse independientemente de como se
 * almacene o se exponga el usuario.
 */
export class Usuario {
  /** Intentos fallidos consecutivos antes del bloqueo temporal (ASVS V2.2.1). */
  static readonly MAX_INTENTOS_FALLIDOS = 5;
  static readonly MINUTOS_BLOQUEO = 15;

  readonly id: string;
  readonly email: Email;
  readonly passwordHash: string;
  readonly rol: RolUsuario;
  readonly activo: boolean;
  readonly mfaActivo: boolean;
  readonly intentosFallidos: number;
  readonly bloqueadoHasta: Date | null;

  constructor(props: UsuarioProps) {
    this.id = props.id;
    this.email = props.email;
    this.passwordHash = props.passwordHash;
    this.rol = props.rol;
    this.activo = props.activo;
    this.mfaActivo = props.mfaActivo;
    this.intentosFallidos = props.intentosFallidos;
    this.bloqueadoHasta = props.bloqueadoHasta;
  }

  /** ¿Hay un bloqueo temporal vigente en este instante? */
  estaBloqueado(ahora: Date = new Date()): boolean {
    return this.bloqueadoHasta !== null && this.bloqueadoHasta > ahora;
  }

  /**
   * Comprueba que la cuenta puede iniciar sesion, al margen de si la
   * contrasena es correcta. Lanza si no puede.
   */
  asegurarPuedeAutenticarse(ahora: Date = new Date()): void {
    if (!this.activo) {
      throw new CuentaInactivaError();
    }
    if (this.estaBloqueado(ahora)) {
      // estaBloqueado() ya garantizo que no es null
      throw new CuentaBloqueadaError(this.bloqueadoHasta as Date);
    }
  }

  /**
   * Estado tras un intento fallido. Devuelve una instancia nueva en vez de
   * mutar: la entidad es inmutable, asi que ningun consumidor puede alterar
   * el contador por su cuenta.
   */
  registrarIntentoFallido(ahora: Date = new Date()): Usuario {
    const intentos = this.intentosFallidos + 1;
    const superoElLimite = intentos >= Usuario.MAX_INTENTOS_FALLIDOS;

    return new Usuario({
      ...this.props(),
      intentosFallidos: intentos,
      bloqueadoHasta: superoElLimite
        ? new Date(ahora.getTime() + Usuario.MINUTOS_BLOQUEO * 60_000)
        : this.bloqueadoHasta,
    });
  }

  /** Estado tras un inicio de sesion correcto: contador y bloqueo a cero. */
  registrarAccesoExitoso(): Usuario {
    return new Usuario({
      ...this.props(),
      intentosFallidos: 0,
      bloqueadoHasta: null,
    });
  }

  /*
    OPERACIONES ADMINISTRATIVAS

    Las ejecuta un SUPERADMIN sobre la cuenta de otra persona. Como las de
    autenticacion, devuelven una instancia nueva: el repositorio persiste el
    resultado completo y ningun consumidor altera la cuenta a medias.

    Ninguna decide si el solicitante PUEDE hacerlo —eso es del caso de uso, que
    conoce al solicitante— ni si queda algun SUPERADMIN activo —eso solo puede
    garantizarlo la base con un bloqueo, ver el repositorio de administracion—.
  */

  /** La cuenta con otro rol. El rol decide que ve y que puede mover esa persona. */
  cambiarRol(nuevoRol: RolUsuario): Usuario {
    return new Usuario({ ...this.props(), rol: nuevoRol });
  }

  /** La cuenta deja de poder autenticarse por cualquier via, contrasena o Google. */
  desactivar(): Usuario {
    return new Usuario({ ...this.props(), activo: false });
  }

  /**
   * La cuenta vuelve a poder autenticarse.
   *
   * No toca el bloqueo temporal: reactivar responde a una decision
   * administrativa y el bloqueo a intentos fallidos recientes, que siguen
   * siendo una senal valida. Quien quiera levantar ambos restablece ademas la
   * contrasena.
   */
  reactivar(): Usuario {
    return new Usuario({ ...this.props(), activo: true });
  }

  /**
   * La cuenta con una contrasena asignada por administracion.
   *
   * Recibe el HASH, no la contrasena: la entidad nunca ve un secreto en claro.
   * Pone a cero el contador y levanta el bloqueo temporal porque restablecer la
   * credencial es justo la respuesta a "no puedo entrar"; mantener el bloqueo
   * dejaria a la persona fuera con la contrasena nueva en la mano.
   */
  restablecerPassword(nuevoPasswordHash: string): Usuario {
    return new Usuario({
      ...this.props(),
      passwordHash: nuevoPasswordHash,
      intentosFallidos: 0,
      bloqueadoHasta: null,
    });
  }

  private props(): UsuarioProps {
    return {
      id: this.id,
      email: this.email,
      passwordHash: this.passwordHash,
      rol: this.rol,
      activo: this.activo,
      mfaActivo: this.mfaActivo,
      intentosFallidos: this.intentosFallidos,
      bloqueadoHasta: this.bloqueadoHasta,
    };
  }
}
