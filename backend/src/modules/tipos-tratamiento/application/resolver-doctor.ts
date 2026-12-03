import { PerfilDoctorPort } from '../../../shared/domain/ports/perfil-doctor.port';
import { DoctorSinPerfilError } from '../domain/errors/tipos-tratamiento.errors';

/**
 * Traduce la identidad del token al perfil de doctor dueño del catalogo.
 *
 * Es una funcion y no un servicio inyectable: no tiene estado ni dependencias
 * propias —recibe el puerto como argumento— y repetir el mismo bloque en varios
 * casos de uso es la clase de duplicacion que diverge cuando uno de ellos cambia.
 *
 * EL PUERTO SE COMPARTE, ESTA FUNCION NO. `PerfilDoctorPort` subio a shared/ al
 * convertirse este modulo en su tercer consumidor, pero el envoltorio sigue
 * siendo local en los tres, y a proposito: lo que cambia entre modulos no es la
 * pregunta sino el error, porque el texto accionable depende de lo que el usuario
 * estaba intentando hacer. Unificar tambien esto obligaria a un mensaje generico
 * —"no tiene perfil de doctor"— que no le dice a nadie que hacer a continuacion.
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
