export const CONFIGURACION_REPOSITORY = Symbol('CONFIGURACION_REPOSITORY');

/**
 * Las claves que existen. Debe coincidir con `chk_configuracion_clave_conocida`:
 * una clave nueva es una migracion, no una cadena libre.
 */
export const ClaveDeConfiguracion = {
  QR_DE_COBRO: 'QR_DE_COBRO',
} as const;

export type ClaveDeConfiguracion =
  (typeof ClaveDeConfiguracion)[keyof typeof ClaveDeConfiguracion];

export interface ValorDeConfiguracion {
  readonly valor: string;
  readonly actualizadoEn: Date;
}

export interface ConfiguracionRepositoryPort {
  /** `null` si la clave nunca se configuro. */
  leer(clave: ClaveDeConfiguracion): Promise<ValorDeConfiguracion | null>;

  /** Crea o sustituye el valor (upsert). */
  guardar(
    clave: ClaveDeConfiguracion,
    valor: string,
  ): Promise<ValorDeConfiguracion>;
}
