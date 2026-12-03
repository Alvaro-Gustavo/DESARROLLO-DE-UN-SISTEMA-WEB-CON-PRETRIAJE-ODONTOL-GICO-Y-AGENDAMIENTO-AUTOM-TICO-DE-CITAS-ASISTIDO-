/**
 * Lectura del directorio publico «Nuestro equipo».
 *
 * UN PUERTO DE LECTURA PROPIO, y no `DoctorRepositoryPort.listar`, porque la
 * pregunta es otra: que se puede ENSENAR a un visitante sin sesion. La respuesta
 * se define aqui campo a campo y no admite «todo el doctor»: ni el usuario, ni
 * la colegiatura, ni el precio de los tratamientos (ver `ListarEquipoPublico`).
 */
export const DIRECTORIO_DE_EQUIPO = Symbol('DIRECTORIO_DE_EQUIPO');

export interface TratamientoPublico {
  readonly id: string;
  readonly nombre: string;
  readonly duracionMinutos: number;
  readonly imagenUrl: string | null;
}

export interface ProfesionalPublico {
  readonly id: string;
  readonly nombrePublico: string | null;
  readonly especialidad: string;
  readonly descripcionCorta: string | null;
  readonly fotoUrl: string | null;
  readonly tratamientos: readonly TratamientoPublico[];
}

export interface DirectorioDeEquipoPort {
  /** Doctores con cuenta activa y, de cada uno, solo lo ofertable. */
  listar(): Promise<readonly ProfesionalPublico[]>;
}
