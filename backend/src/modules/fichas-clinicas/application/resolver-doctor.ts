import { DoctorSinPerfilError } from '../domain/errors/fichas-clinicas.errors';
import { PerfilDoctorPort } from '../../../shared/domain/ports/perfil-doctor.port';

/**
 * Traduce la identidad del token al perfil de doctor que firma o consulta.
 *
 * Es una funcion y no un servicio inyectable a proposito: no tiene estado, no
 * tiene dependencias propias —recibe el puerto como argumento— y repetir el
 * mismo bloque de cuatro lineas en cuatro casos de uso es justo la clase de
 * duplicacion que acaba divergiendo cuando uno de ellos cambia.
 *
 * Lanza DoctorSinPerfilError (403) si la cuenta tiene rol ODONTOLOGO pero no
 * tiene fila en `doctores`. La alternativa —devolver null y dejar que cada
 * llamante decida— repartiria por el modulo una decision de seguridad que debe
 * ser identica en todos: sin perfil de doctor no se firma ni se lee nada.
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
