import type { PerfilDoctorPort } from '../../../shared/domain/ports/perfil-doctor.port';
import type { Solicitante } from '../../../shared/domain/solicitante';
import { RolUsuario } from '../../auth/domain/entities/usuario.entity';

/**
 * Que parte de la agenda ve un ODONTOLOGO: la suya, y nada mas.
 *
 * CAMBIO DE POLITICA DEL 2026-10-09. Hasta entonces la agenda era «informacion
 * operativa compartida» para todo el personal, y un odontologo podia leer la de
 * sus colegas para derivar o cubrir una ausencia. Se cerro porque una cita dice
 * QUIEN viene, CUANDO y A QUE tratamiento: la agenda de un colega es la lista de
 * sus pacientes, y el odontologo no necesita la de nadie mas para atender la
 * suya. Recepcion conserva la vista consolidada: agenda, cobra y reparte.
 *
 * LA RESTRICCION SE IMPONE EN LA CONSULTA, NO SE FILTRA DESPUES. El `doctorId`
 * que devuelve esta funcion entra en el `WHERE` de Prisma, de modo que las citas
 * ajenas no salen de PostgreSQL. Filtrar un array en el servidor —o peor, en el
 * navegador— seria correcto en apariencia y fragil en la practica: el total de
 * la paginacion contaria citas ajenas y cualquier lectura nueva que olvidara el
 * filtro las serviria.
 *
 * Devuelve:
 *   - `undefined` si el solicitante NO es odontologo: no hay nada que imponer.
 *   - `null` si es odontologo SIN perfil profesional: no tiene agenda propia, y
 *     el caso de uso responde vacio o 404 en vez de devolver la de todos.
 *   - el `doctores.id` propio en cualquier otro caso.
 */
export async function doctorImpuestoA(
  perfiles: PerfilDoctorPort,
  solicitante: Solicitante,
): Promise<string | null | undefined> {
  if (solicitante.rol !== RolUsuario.ODONTOLOGO) {
    return undefined;
  }

  return perfiles.resolverDoctorIdPorUsuario(solicitante.usuarioId);
}

/**
 * ¿Puede este solicitante operar sobre una cita de ese doctor?
 *
 * Para las lecturas y escrituras de UNA cita. Quien no es odontologo pasa sin
 * condicion —su alcance lo decide `esPersonal()` en cada caso de uso—; el
 * odontologo solo sobre las suyas. El caso de uso traduce el `false` a 404, no a
 * 403: un 403 confirmaria que ese identificador es una cita real de un colega.
 */
export async function alcanzaLaCita(
  perfiles: PerfilDoctorPort,
  solicitante: Solicitante,
  doctorDeLaCita: string,
): Promise<boolean> {
  const impuesto = await doctorImpuestoA(perfiles, solicitante);
  return impuesto === undefined || impuesto === doctorDeLaCita;
}
