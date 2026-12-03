import { Solicitante } from '../../../shared/domain/solicitante';
import { RolUsuario } from '../../auth/domain/entities/usuario.entity';

/**
 * Quien puede acercarse al historial clinico, y por que este conjunto y no otro.
 *
 * NO REUTILIZA `esPersonal()` del nucleo compartido, siguiendo la regla que dejo
 * fijada el bug del modulo de Doctores: cada modulo justifica su propio
 * conjunto en vez de heredar el de otro. Alli el helper compartido
 * —SUPERADMIN + RECEPCIONISTA + ODONTOLOGO— se traslado sin revisar y dejo que
 * un odontologo reescribiera el perfil de un colega.
 *
 * Aqui el conjunto correcto es el MAS ESTRECHO de todo el sistema hasta ahora,
 * y la exclusion que lo define es la de RECEPCIONISTA:
 *
 *   - RECEPCIONISTA agenda, reprograma y cobra. Para eso necesita saber que
 *     existe una cita y cuanto cuesta un tratamiento, no que le diagnosticaron
 *     al paciente. El diagnostico es dato de categoria especial (salud) y su
 *     acceso se rige por necesidad clinica, no por pertenecer a la plantilla
 *     (minimo privilegio, ASVS V4.1.3).
 *   - PACIENTE tambien queda fuera. Ver la nota de alcance mas abajo.
 *
 * Contrasta a proposito con Citas, donde el conjunto amplio SI era correcto
 * porque la agenda de una clinica es informacion operativa compartida. Un
 * historial clinico no lo es.
 */
export const ROLES_CON_ACCESO_CLINICO: readonly RolUsuario[] = [
  RolUsuario.SUPERADMIN,
  RolUsuario.ODONTOLOGO,
  // RECEPCIONISTA queda FUERA: agenda y cobra, no diagnostica.
  // PACIENTE queda FUERA: ver la nota de alcance al pie de este archivo.
];

export const tieneAccesoClinico = (solicitante: Solicitante): boolean =>
  ROLES_CON_ACCESO_CLINICO.includes(solicitante.rol);

/**
 * El SUPERADMIN entra en "modo auditoria": lee cualquier ficha, no escribe
 * ninguna.
 *
 * Es literalmente lo que dice el COMMENT auditado de la tabla —"acceso EXCLUSIVO
 * al doctor_id asignado + SuperAdmin en modo auditoria"—. Separar lectura de
 * escritura importa: un administrador necesita poder investigar un incidente,
 * pero no puede firmar un acto medico, porque no lo ejecuto. Permitirselo
 * produciria fichas sin responsable clinico real en una tabla que no admite
 * correccion.
 */
export const esAuditor = (solicitante: Solicitante): boolean =>
  solicitante.rol === RolUsuario.SUPERADMIN;

/**
 * Solo un odontologo firma actos clinicos.
 *
 * Deliberadamente NO incluye a SUPERADMIN, por el motivo de arriba.
 */
export const puedeFirmarActoClinico = (solicitante: Solicitante): boolean =>
  solicitante.rol === RolUsuario.ODONTOLOGO;

/*
 * NOTA DE ALCANCE — el paciente no accede a su propia ficha por esta API.
 *
 * Es una decision tomada explicitamente, no un olvido, y tiene dos apoyos:
 *
 *   1. El COMMENT auditado de `fichas_clinicas` restringe el acceso al doctor
 *      asignado y al SuperAdmin. Ampliarlo por iniciativa del modulo
 *      contradiria el DDL que ya paso auditoria.
 *   2. Resolver el `usuarioId` del token hasta el `paciente_id` de su ficha
 *      exigiria acoplar este modulo con el de Pacientes — el mismo acoplamiento
 *      que Citas difirio deliberadamente.
 *
 * COSTE ASUMIDO, y conviene que conste sin adornos: el paciente es el titular de
 * estos datos y el Habeas Data (Art. 130 CPE Bolivia) le reconoce derecho de
 * acceso sobre ellos. Que este modulo no ofrezca ese endpoint no extingue el
 * derecho; lo deja fuera de la via automatica, atendible por un procedimiento
 * documentado aparte. Cerrarlo del todo es trabajo pendiente, no una decision ya
 * cerrada a favor de negarlo.
 */
