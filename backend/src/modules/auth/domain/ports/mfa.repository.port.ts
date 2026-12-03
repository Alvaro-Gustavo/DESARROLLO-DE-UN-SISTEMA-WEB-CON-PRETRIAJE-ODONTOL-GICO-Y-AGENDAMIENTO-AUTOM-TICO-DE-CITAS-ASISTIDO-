export const MFA_REPOSITORY = Symbol('MFA_REPOSITORY');

/** Lo que el segundo factor necesita de la cuenta. Nunca sale del backend. */
export interface EstadoMfa {
  readonly activo: boolean;
  /** Secreto TOTP cifrado (base64). NULL si nunca se inicio un alta. */
  readonly secretoCifrado: string | null;
}

/**
 * Persistencia del MFA, aparte de `UsuarioRepositoryPort` a proposito: la
 * entidad `Usuario` viaja por todo el sistema (login, administracion, perfil) y
 * el secreto no debe ir con ella. Solo los casos de uso del MFA lo leen.
 */
export interface MfaRepositoryPort {
  leerEstado(usuarioId: string): Promise<EstadoMfa | null>;

  /**
   * Guarda el secreto de un alta EN CURSO (sin activar). Devuelve `false` si el
   * MFA ya estaba activo: un alta nueva no puede pisar el secreto vigente.
   */
  guardarSecretoPendiente(
    usuarioId: string,
    secretoCifrado: string,
  ): Promise<boolean>;

  /**
   * Activa el MFA y guarda los hashes de los codigos de recuperacion, todo en
   * una transaccion. `false` si ya estaba activo o no habia secreto pendiente.
   */
  activar(
    usuarioId: string,
    hashesDeRecuperacion: string[],
    secretoCifrado: string,
  ): Promise<boolean>;

  /**
   * Consume un paso TOTP si es posterior al ultimo y el secreto sigue vigente.
   */
  registrarCodigoUsado(
    usuarioId: string,
    paso: number,
    secretoCifrado: string,
    codigo: string,
  ): Promise<boolean>;

  /** Marca usado un codigo de recuperacion vigente. `false` si no habia. */
  consumirCodigoDeRecuperacion(
    usuarioId: string,
    codigoHash: string,
  ): Promise<boolean>;
}
