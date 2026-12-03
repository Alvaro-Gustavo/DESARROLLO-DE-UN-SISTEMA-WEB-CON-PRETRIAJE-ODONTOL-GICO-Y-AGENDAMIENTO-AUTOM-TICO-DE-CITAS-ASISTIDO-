import { RolUsuario } from '../../auth/domain/entities/usuario.entity';

/** El paciente genera su orientación. Recepción no recibe resultados clínicos. */
export const ROLES_QUE_CLASIFICAN: readonly RolUsuario[] = [
  RolUsuario.PACIENTE,
];

/** La lectura posterior exige además una cita del odontólogo autenticado. */
export const ROLES_QUE_LEEN_SESION: readonly RolUsuario[] = [
  RolUsuario.ODONTOLOGO,
];

export const esAutotriaje = (rol: RolUsuario): boolean =>
  rol === RolUsuario.PACIENTE;

export const LAS_DOS_ASIMETRIAS = {
  pacienteClasificaPeroNoLee:
    ROLES_QUE_CLASIFICAN.includes(RolUsuario.PACIENTE) &&
    !ROLES_QUE_LEEN_SESION.includes(RolUsuario.PACIENTE),
  odontologoLeePeroNoClasifica:
    ROLES_QUE_LEEN_SESION.includes(RolUsuario.ODONTOLOGO) &&
    !ROLES_QUE_CLASIFICAN.includes(RolUsuario.ODONTOLOGO),
} as const;
