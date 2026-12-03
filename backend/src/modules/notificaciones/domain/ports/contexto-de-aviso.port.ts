export const CONTEXTO_DE_AVISO = Symbol('CONTEXTO_DE_AVISO');

/** Lo minimo de una cita para redactar un aviso en vivo. */
export interface ContextoDeAviso {
  /** La cuenta que recibe los avisos del paciente: el propio o su tutor. */
  readonly responsableId: string | null;
  readonly pacienteNombre: string;
  readonly tratamiento: string;
  readonly inicio: Date;
}

export interface ContextoDeAvisoPort {
  contextoDe(citaId: string): Promise<ContextoDeAviso | null>;
  /** Solo para eventos clínicos; nunca se usa al redactar un aviso a recepción. */
  antecedenteParaDoctor(
    citaId: string,
  ): Promise<{
    usuarioDoctorId: string;
    urgencia: string;
    descripcion: string | null;
  } | null>;
}
