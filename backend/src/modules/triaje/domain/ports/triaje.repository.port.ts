import type { ClasificacionDeTriaje } from '../contrato-clasificacion';

export const TRIAJE_REPOSITORY = Symbol('TRIAJE_REPOSITORY');

export interface DatosNuevaSesionTriaje {
  /** Motivo exacto del paciente; el adaptador lo cifra y nunca lo serializa. */
  readonly descripcionOriginal?: string;
  /**
   * Opcional: el triaje suele ocurrir antes de que exista ficha de paciente —
   * una llamada de alguien que aun no es paciente de la clinica.
   */
  readonly pacienteId?: string;
  readonly clasificacion: ClasificacionDeTriaje;
  /** Identificador exacto del modelo. Sin el, la evaluacion mezcla versiones. */
  readonly modelo: string;
  readonly versionPrompt: string;
  /**
   * Recuento de PII redactada en la entrada, por categoria. Se guarda el
   * RECUENTO, jamas el valor: permite auditar que la minimizacion ocurrio sin
   * reescribir el dato en la tabla.
   */
  readonly redacciones: Readonly<Record<string, number>>;
}

export interface SesionTriaje {
  readonly id: string;
  readonly pacienteId: string | null;
  readonly clasificacion: ClasificacionDeTriaje;
  readonly creadoEn: Date;
}

/**
 * Persistencia del triaje.
 *
 * SOLO ESCRITURA Y LECTURA POR ID. No hay `actualizar` ni `eliminar`, y no es un
 * descuido: `triaje_sesiones` es append-only por trigger (SQLSTATE 23001). Una
 * prediccion que se pudiera reescribir tras conocer el desenlace no permitiria
 * evaluar nada — seria corregir el pronostico una vez visto el partido.
 *
 * Tampoco hay listado: no existe todavia ningun consumidor que lo necesite, y
 * un metodo sin consumidor es una decision de diseño tomada a ciegas.
 */
export interface TriajeRepositoryPort {
  crear(datos: DatosNuevaSesionTriaje): Promise<SesionTriaje>;

  buscarPorId(
    id: string,
    usuarioOdontologoId?: string,
  ): Promise<SesionTriaje | null>;
}
