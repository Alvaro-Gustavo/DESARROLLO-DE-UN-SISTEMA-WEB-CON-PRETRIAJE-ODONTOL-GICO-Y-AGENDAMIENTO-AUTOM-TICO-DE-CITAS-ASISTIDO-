export const SESION_REPOSITORY = Symbol('SESION_REPOSITORY');

/** Valores del enum `metodo_autenticacion`. */
export const MetodoAutenticacion = {
  PASSWORD: 'PASSWORD',
  GOOGLE: 'GOOGLE',
  FACEBOOK: 'FACEBOOK',
} as const;
export type MetodoAutenticacion =
  (typeof MetodoAutenticacion)[keyof typeof MetodoAutenticacion];

/** Valores del enum `motivo_cierre_sesion`. */
export const MotivoCierreSesion = {
  LOGOUT: 'LOGOUT',
  REVOCADA_POR_ADMIN: 'REVOCADA_POR_ADMIN',
  REUTILIZACION_DE_TOKEN: 'REUTILIZACION_DE_TOKEN',
} as const;
export type MotivoCierreSesion =
  (typeof MotivoCierreSesion)[keyof typeof MotivoCierreSesion];

/**
 * Desde donde y como se entra. Lo arma la presentacion a partir de la peticion
 * (`req.ip` con `trust proxy`, cabecera User-Agent) y lo completa el caso de uso
 * con el metodo y si hubo segundo factor.
 */
export interface ContextoDeAcceso {
  readonly ip: string | null;
  readonly navegador: string | null;
}

export interface DatosDeSesionNueva extends ContextoDeAcceso {
  readonly usuarioId: string;
  readonly metodo: MetodoAutenticacion;
  readonly conMfa: boolean;
}

export interface ResumenDeSesion {
  readonly id: string;
  readonly fechaInicio: Date;
  readonly ip: string | null;
  readonly navegador: string | null;
  readonly metodo: MetodoAutenticacion;
  readonly conMfa: boolean;
  readonly ultimoUso: Date;
  readonly fechaCierre: Date | null;
  readonly motivo: MotivoCierreSesion | null;
}

export interface SesionRepositoryPort {
  /** Abre la fila y devuelve su id, que llevaran todos sus refresh tokens. */
  abrir(datos: DatosDeSesionNueva): Promise<string>;

  /** ¿Sigue abierta? `false` tambien si no existe. */
  estaAbierta(sesionId: string): Promise<boolean>;

  /** Anota una renovacion. No falla si la sesion ya esta cerrada. */
  registrarUso(sesionId: string, instante: Date): Promise<void>;

  /**
   * Cierra la sesion Y revoca sus refresh tokens vivos, en una transaccion: una
   * sesion cerrada con un token canjeable seguiria abierta de hecho. `false` si
   * no existia, no era de ese usuario o ya estaba cerrada.
   */
  cerrar(
    usuarioId: string,
    sesionId: string,
    motivo: MotivoCierreSesion,
  ): Promise<boolean>;

  /** Cierra todas las abiertas del usuario. Devuelve cuantas cerro. */
  cerrarTodasDelUsuario(
    usuarioId: string,
    motivo: MotivoCierreSesion,
  ): Promise<number>;

  /** Las mas recientes primero. */
  listarDelUsuario(usuarioId: string, limite: number): Promise<ResumenDeSesion[]>;
}
