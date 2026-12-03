import { RefreshToken } from '../entities/refresh-token.entity';

/**
 * Puerto de persistencia de refresh tokens.
 *
 * Mismo criterio que USUARIO_REPOSITORY: el dominio declara QUE necesita e
 * infraestructura decide COMO. El caso de uso nunca ve Prisma.
 */
export const REFRESH_TOKEN_REPOSITORY = Symbol('REFRESH_TOKEN_REPOSITORY');

export interface CrearRefreshTokenDatos {
  readonly usuarioId: string;
  readonly tokenHash: string;
  readonly expiraEn: Date;
  /** Sesion a la que pertenece; la rotacion la hereda del token anterior. */
  readonly sesionId: string | null;
}

export interface RefreshTokenRepositoryPort {
  /** Busca por el hash SHA-256 del token, nunca por el token en claro. */
  buscarPorHash(tokenHash: string): Promise<RefreshToken | null>;

  /** Persiste un token nuevo y devuelve la entidad ya con su id. */
  guardar(datos: CrearRefreshTokenDatos): Promise<RefreshToken>;

  /** Consume el token vigente y crea su sustituto en la misma transaccion. */
  rotar(
    anteriorId: string,
    sustituto: CrearRefreshTokenDatos,
    ahora: Date,
  ): Promise<boolean>;

  /**
   * Revoca por hash, de forma IDEMPOTENTE: si no existe o ya estaba revocado
   * no lanza. Cerrar sesion dos veces no debe fallar.
   */
  revocarPorHash(tokenHash: string): Promise<void>;

  /**
   * Revoca TODOS los tokens vigentes del usuario.
   *
   * Es la reaccion a detectar reutilizacion de un token ya revocado: si un
   * token consumido reaparece, o bien el legitimo lo reenvio, o bien alguien
   * lo robo. No se puede distinguir, asi que se invalida la familia entera y
   * se obliga a autenticarse de nuevo.
   */
  revocarTodosDelUsuario(usuarioId: string): Promise<void>;
}
