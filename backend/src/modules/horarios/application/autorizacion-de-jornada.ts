import { Solicitante, esPersonal } from '../../../shared/domain/solicitante';
import { PerfilDoctorPort } from '../../../shared/domain/ports/perfil-doctor.port';
import { RolUsuario } from '../../auth/domain/entities/usuario.entity';
import {
  DoctorDeJornadaNoEncontradoError,
  DoctorSinPerfilError,
  JornadaAjenaNoModificableError,
} from '../domain/errors/horarios.errors';

/**
 * Reglas de acceso a la jornada de un profesional.
 *
 * Viven en la capa de aplicacion y no en un guard por el motivo que documenta
 * `Solicitante`: RolesGuard sabe si un ODONTOLOGO puede entrar al endpoint, pero
 * no si ESTA jornada es suya. Responder eso exige resolver su perfil de doctor,
 * y eso ya es logica de negocio (ASVS V4.1.3).
 *
 * Se extraen a un modulo propio porque los cuatro casos de uso que escriben
 * —definir jornada, registrar, listar y eliminar excepciones— aplican los mismos
 * escalones. Duplicarlos cuatro veces es exactamente como se consiguen cuatro
 * variantes que divergen en el tercer cambio.
 */

/**
 * Resuelve el `doctores.id` del solicitante, si tiene perfil.
 *
 * Devuelve null cuando no lo tiene: es la distincion ROL / PERFIL que documenta
 * `PerfilDoctorPort`. Una cuenta puede tener rol ODONTOLOGO sin tener todavia la
 * fila de `doctores`, y que eso sea un error depende de la operacion.
 */
const doctorIdDelSolicitante = async (
  solicitante: Solicitante,
  perfiles: PerfilDoctorPort,
): Promise<string | null> =>
  solicitante.rol === RolUsuario.ODONTOLOGO
    ? perfiles.resolverDoctorIdPorUsuario(solicitante.usuarioId)
    : null;

/**
 * El profesional cuyo perfil corresponde al solicitante.
 *
 * Para los endpoints `mi-jornada`, donde el doctor nunca viaja en la ruta. Es la
 * misma garantia que saco `creadoPor` del cuerpo en Citas: si el cliente pudiera
 * enviar el doctor, cualquiera con permiso de escritura podria reescribir la
 * jornada de un colega.
 *
 * @throws DoctorSinPerfilError si la cuenta no tiene perfil de doctor dado de alta.
 */
export const exigirDoctorPropio = async (
  solicitante: Solicitante,
  perfiles: PerfilDoctorPort,
): Promise<string> => {
  const doctorId = await doctorIdDelSolicitante(solicitante, perfiles);

  if (doctorId === null) {
    throw new DoctorSinPerfilError();
  }

  return doctorId;
};

/**
 * ¿Puede el solicitante LEER la jornada de este profesional?
 *
 * Todo el personal puede: recepcion necesita ver las tres agendas para gestionar
 * la ocupacion, y un odontologo ve la de un colega igual que ve su perfil en el
 * listado.
 *
 * SEGUNDA LINEA, NO LA PRIMERA. Por HTTP, un paciente no llega hasta aqui: el
 * `@Roles` del endpoint no lo incluye y RolesGuard lo detiene con 403 sin tocar
 * la base. Ese 403 no filtra nada —se emite antes de saber si el doctor
 * existe—, asi que no hay conflicto con el criterio IDOR de ASVS V4.1.1, que
 * aplica cuando la respuesta REVELA la existencia del recurso.
 *
 * Esta comprobacion existe para los consumidores internos: el dia que el modulo
 * de disponibilidad o un trabajo en segundo plano invoquen el caso de uso sin
 * pasar por el guard, la regla sigue puesta. Devuelve 404 y no 403 por el mismo
 * criterio de siempre: si se alcanza, el solicitante no tiene por que saber si
 * ese doctor existe.
 *
 * El paciente SI necesita saber cuando hay hueco, pero no consulta esto: lo
 * consulta el modulo de disponibilidad, que lee la jornada por dentro y devuelve
 * huecos ofertables, nunca la configuracion laboral del profesional.
 *
 * @throws DoctorDeJornadaNoEncontradoError si el solicitante no es personal.
 */
export const exigirPuedeLeerJornada = (solicitante: Solicitante): void => {
  if (!esPersonal(solicitante)) {
    throw new DoctorDeJornadaNoEncontradoError();
  }
};

/**
 * ¿Puede el solicitante MODIFICAR la jornada semanal de este profesional?
 *
 * Dos escalones, en este orden:
 *
 *   1. Quien no es personal y no es el titular recibe 404 (IDOR).
 *   2. El personal SI puede ver cualquier jornada, y el listado se la muestra;
 *      pero verla no es editarla. La jornada determina cuando se le pueden
 *      agendar pacientes, asi que solo la cambia el titular o un administrador.
 *      Aqui procede 403: ocultar un recurso que el solicitante acaba de leer no
 *      ocultaria nada y seria incoherente.
 *
 * RECEPCION NO PUEDE, y es deliberado. RN-02 dice que la jornada es
 * "configurable por profesional": es su disponibilidad laboral, no un dato
 * operativo del dia. Que recepcion pudiera reescribirla permitiria asignarle
 * turnos a un odontologo sin su consentimiento. Para el caso real en que
 * recepcion necesita intervenir —el doctor avisa de que esta enfermo y no va a
 * entrar al sistema— existen las EXCEPCIONES, que si le estan abiertas.
 *
 * @throws DoctorDeJornadaNoEncontradoError si el solicitante no es personal ni titular.
 * @throws JornadaAjenaNoModificableError si es personal pero ni titular ni administrador.
 */
export const exigirPuedeModificarJornada = async (
  doctorId: string,
  solicitante: Solicitante,
  perfiles: PerfilDoctorPort,
): Promise<void> => {
  const propio = await doctorIdDelSolicitante(solicitante, perfiles);
  const esTitular = propio !== null && propio === doctorId;
  const esAdministrador = solicitante.rol === RolUsuario.SUPERADMIN;

  // Escalon 1 — IDOR.
  if (!esPersonal(solicitante) && !esTitular) {
    throw new DoctorDeJornadaNoEncontradoError();
  }

  // Escalon 2 — ver no es editar.
  if (!esAdministrador && !esTitular) {
    throw new JornadaAjenaNoModificableError();
  }
};

/**
 * ¿Puede el solicitante registrar o retirar EXCEPCIONES de este profesional?
 *
 * Mas permisivo que la jornada semanal: recepcion tambien puede. La asimetria
 * responde a un caso real y no a una conveniencia — el odontologo avisa por
 * telefono de que esta enfermo y no va a entrar al sistema, y alguien tiene que
 * cerrar su agenda del dia antes de que un paciente reserve un hueco que nadie
 * va a atender. Dejar eso solo en manos del titular significaria que la agenda
 * de un profesional ausente sigue ofertandose.
 *
 * El riesgo de abrir esto a recepcion es acotado: una excepcion afecta a FECHAS
 * CONCRETAS y se puede retirar, mientras que la jornada semanal es permanente.
 *
 * @throws DoctorDeJornadaNoEncontradoError si el solicitante no es personal ni titular.
 */
export const exigirPuedeGestionarExcepciones = async (
  doctorId: string,
  solicitante: Solicitante,
  perfiles: PerfilDoctorPort,
): Promise<void> => {
  const propio = await doctorIdDelSolicitante(solicitante, perfiles);
  const esTitular = propio !== null && propio === doctorId;

  if (!esPersonal(solicitante) && !esTitular) {
    throw new DoctorDeJornadaNoEncontradoError();
  }

  // Un ODONTOLOGO que no es el titular no pasa de aqui: cerrarle el dia a un
  // colega no es asunto suyo. SUPERADMIN y RECEPCIONISTA si, por lo anterior.
  if (solicitante.rol === RolUsuario.ODONTOLOGO && !esTitular) {
    throw new JornadaAjenaNoModificableError();
  }
};
