export interface RefreshTokenProps {
  readonly id: string;
  readonly usuarioId: string;
  readonly tokenHash: string;
  readonly expiraEn: Date;
  readonly revocado: boolean;
  readonly creadoEn: Date;
  /** NULL solo en tokens anteriores al control de sesiones. */
  readonly sesionId: string | null;
}

/**
 * Entidad de dominio RefreshToken.
 *
 * Campos tomados del modelo RefreshToken de prisma/schema.prisma, pero sin
 * importar nada de @prisma/client: el mapeo fila <-> entidad vive en el
 * repositorio de infraestructura.
 *
 * Inmutable, igual que Usuario: los cambios de estado devuelven instancias
 * nuevas, de modo que ningun consumidor pueda marcar un token como revocado
 * por su cuenta sin pasar por el repositorio.
 */
export class RefreshToken {
  readonly id: string;
  readonly usuarioId: string;
  readonly tokenHash: string;
  readonly expiraEn: Date;
  readonly revocado: boolean;
  readonly creadoEn: Date;
  readonly sesionId: string | null;

  constructor(props: RefreshTokenProps) {
    this.id = props.id;
    this.usuarioId = props.usuarioId;
    this.tokenHash = props.tokenHash;
    this.expiraEn = props.expiraEn;
    this.revocado = props.revocado;
    this.creadoEn = props.creadoEn;
    this.sesionId = props.sesionId;
  }

  /** ¿Paso ya su fecha de expiracion? */
  estaExpirado(ahora: Date): boolean {
    return this.expiraEn <= ahora;
  }

  /**
   * ¿Puede canjearse por un par de tokens nuevos?
   *
   * Un token revocado NO es utilizable, pero su revocacion tiene significado
   * propio: si alguien lo presenta, es senal de reutilizacion y el caso de uso
   * debe reaccionar revocando toda la familia. Por eso `revocado` se consulta
   * aparte y no solo a traves de este metodo.
   */
  esUtilizable(ahora: Date): boolean {
    return !this.revocado && !this.estaExpirado(ahora);
  }

  /** Estado tras revocarlo. Devuelve instancia nueva; no muta. */
  revocar(): RefreshToken {
    return new RefreshToken({ ...this.props(), revocado: true });
  }

  private props(): RefreshTokenProps {
    return {
      id: this.id,
      usuarioId: this.usuarioId,
      tokenHash: this.tokenHash,
      expiraEn: this.expiraEn,
      revocado: this.revocado,
      creadoEn: this.creadoEn,
      sesionId: this.sesionId,
    };
  }
}
