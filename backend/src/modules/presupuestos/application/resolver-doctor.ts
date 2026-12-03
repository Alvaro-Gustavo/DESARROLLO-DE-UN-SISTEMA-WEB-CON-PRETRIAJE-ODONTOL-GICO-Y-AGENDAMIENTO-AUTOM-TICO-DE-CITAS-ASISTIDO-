import { DoctorSinPerfilError } from '../domain/errors/presupuestos.errors';
import { PerfilDoctorPort } from '../../../shared/domain/ports/perfil-doctor.port';

/**
 * Traduce la identidad del token al perfil de doctor que emite o envia.
 *
 * Es una funcion y no un servicio inyectable: no tiene estado ni dependencias
 * propias —recibe el puerto como argumento— y repetir el mismo bloque en varios
 * casos de uso es la clase de duplicacion que diverge cuando uno de ellos cambia.
 *
 * Lanza DoctorSinPerfilError (403) si la cuenta tiene rol ODONTOLOGO pero no
 * tiene fila en `doctores`. La alternativa —devolver null y que cada llamante
 * decida— repartiria por el modulo una decision de seguridad que debe ser
 * identica en todos.
 */
export const resolverDoctorIdObligatorio = async (
  perfiles: PerfilDoctorPort,
  usuarioId: string,
): Promise<string> => {
  const doctorId = await perfiles.resolverDoctorIdPorUsuario(usuarioId);

  if (doctorId === null) {
    throw new DoctorSinPerfilError();
  }

  return doctorId;
};
