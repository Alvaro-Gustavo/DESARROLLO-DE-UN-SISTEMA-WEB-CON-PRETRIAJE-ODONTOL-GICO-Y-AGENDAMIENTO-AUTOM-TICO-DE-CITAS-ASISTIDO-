import { Solicitante } from '../../../shared/domain/solicitante';
import { RolUsuario } from '../../auth/domain/entities/usuario.entity';

/**
 * Quien puede VER un perfil de recepcionista.
 *
 * Se declara aqui en vez de reutilizar `esPersonal()` de shared, y esa decision
 * es consecuencia directa del bug corregido en el modulo de Doctores:
 * `ROLES_PERSONAL` incluye ODONTOLOGO, y trasladar ese helper sin revisarlo
 * dejo que un odontologo reescribiera el perfil de un colega. El helper no era
 * el problema; copiarlo a un dominio con reglas distintas, si.
 *
 * Aqui el conjunto correcto es mas estrecho:
 *
 *   - SUPERADMIN      administra el personal.
 *   - RECEPCIONISTA   es un directorio interno de su propio equipo.
 *   - ODONTOLOGO      NO. Un odontologo necesita consultar el cuadro de
 *                     doctores para derivar a un paciente, y las fichas de
 *                     pacientes para atenderlos. No tiene ningun motivo
 *                     clinico ni administrativo para enumerar al personal de
 *                     recepcion (minimo privilegio, ASVS V4.1.3).
 *   - PACIENTE        NO, evidentemente.
 *
 * Cualquier modulo futuro que necesite un predicado de este tipo debe
 * justificar su propio conjunto en vez de heredar el de otro.
 */
export const ROLES_CON_VISIBILIDAD: readonly RolUsuario[] = [
  RolUsuario.SUPERADMIN,
  RolUsuario.RECEPCIONISTA,
];

export const puedeVerRecepcionistas = (solicitante: Solicitante): boolean =>
  ROLES_CON_VISIBILIDAD.includes(solicitante.rol);
