import { PaginaDe } from '../../../../shared/domain/pagina';
import { RolUsuario, Usuario } from '../entities/usuario.entity';
import { Email } from '../value-objects/email.vo';

/**
 * Puerto de la administracion de cuentas.
 *
 * Separado de USUARIO_REPOSITORY a proposito (segregacion de interfaces): el
 * login no necesita crear cuentas ni cambiar roles, y ensanchar su puerto
 * obligaria a cada doble de prueba del login a implementar operaciones que no
 * usa. La fila es la misma; las preguntas son distintas.
 */
export const ADMINISTRACION_USUARIOS_REPOSITORY = Symbol(
  'ADMINISTRACION_USUARIOS_REPOSITORY',
);

export interface DatosNuevaCuenta {
  readonly email: Email;
  readonly rol: RolUsuario;
  readonly passwordHash: string;
  readonly identidadFacebook?: string;
}

export interface CriteriosListadoUsuarios {
  readonly pagina: number;
  readonly tamanoPagina: number;
  readonly rol?: RolUsuario;
  readonly activo?: boolean;
  /** Fragmento del correo, sin distinguir mayusculas. */
  readonly texto?: string;
  /**
   * Solo cuentas sin perfil de odontologo, recepcionista ni paciente: las que
   * se pueden vincular a un perfil nuevo.
   */
  readonly sinPerfil?: boolean;
}

export interface AdministracionUsuariosRepositoryPort {
  /** Lanza CorreoYaRegistradoError si el correo ya tiene cuenta. */
  crear(datos: DatosNuevaCuenta): Promise<Usuario>;

  buscarPorId(id: string): Promise<Usuario | null>;

  listar(criterios: CriteriosListadoUsuarios): Promise<PaginaDe<Usuario>>;

  /**
   * Persiste un cambio administrativo —rol, estado o contrasena— y CIERRA TODAS
   * LAS SESIONES de la cuenta, en una sola transaccion.
   *
   * Dos garantias que solo la base puede dar, y por eso viven aqui:
   *   - Al terminar queda al menos un SUPERADMIN activo; si no, lanza
   *     UltimoSuperadminError y no se escribe nada.
   *   - Los refresh tokens se revocan en la misma transaccion: no existe un
   *     instante en que la cuenta ya cambio y sus sesiones siguen renovandose.
   */
  guardarCambioAdministrativo(usuario: Usuario): Promise<void>;
}
