export const FICHA_CONFIRMACION_PORT = Symbol('FICHA_CONFIRMACION_PORT');

export interface FichaConfirmacion {
  readonly porcentaje?: number;
  readonly paciente: string;
  readonly tratamiento: string;
  readonly profesional: string | null;
  readonly especialidad: string;
  readonly total: string | null;
  readonly adelanto: string | null;
  readonly saldo: string | null;
  readonly verificadoEn: string;
}

export interface FichaConfirmacionPort {
  consultarPropias(
    ids: readonly string[],
    pacienteId?: string,
  ): Promise<ReadonlyMap<string, FichaConfirmacion>>;
}
