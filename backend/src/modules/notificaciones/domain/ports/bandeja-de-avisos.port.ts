export const BANDEJA_DE_AVISOS = Symbol('BANDEJA_DE_AVISOS');

export interface NuevoAviso {
  readonly usuarioId: string;
  readonly tipo: string;
  readonly titulo: string;
  readonly mensaje: string;
  readonly citaId: string | null;
}

export interface AvisoGuardado extends NuevoAviso {
  readonly id: string;
  readonly creadoEn: Date;
  readonly leidoEn: Date | null;
}

/**
 * La bandeja de la campanita (`avisos_en_app`): una fila por destinatario.
 * Cada metodo de lectura o escritura lleva el usuario en el WHERE: nadie toca
 * la bandeja de otro aunque adivine un id.
 */
export interface BandejaDeAvisosPort {
  guardar(avisos: readonly NuevoAviso[]): Promise<AvisoGuardado[]>;

  /** Ids de las recepcionistas con la cuenta activa: destino de «a recepcion». */
  recepcionistasActivas(): Promise<string[]>;

  /** Los mas recientes primero. */
  listar(usuarioId: string, limite: number): Promise<AvisoGuardado[]>;

  contarNoLeidos(usuarioId: string): Promise<number>;

  /** `false` si no existe o no es suyo. Idempotente si ya estaba leido. */
  marcarLeido(usuarioId: string, avisoId: string): Promise<boolean>;

  /** Devuelve cuantos marco. */
  marcarTodosLeidos(usuarioId: string): Promise<number>;
}
