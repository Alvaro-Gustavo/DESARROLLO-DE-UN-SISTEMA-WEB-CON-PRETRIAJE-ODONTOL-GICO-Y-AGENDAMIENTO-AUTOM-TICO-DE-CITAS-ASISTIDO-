import { api } from '@/lib/http/cliente';
import type {
  CrearUsuario,
  PaginaRespuesta,
  RolUsuario,
  UsuarioCuenta,
} from '@/types/api';

/**
 * Administracion de cuentas (`/usuarios`). TODO el controlador es solo
 * SUPERADMIN en el backend; cualquier otro rol recibe 403.
 *
 * Cambiar el rol, desactivar o asignar contrasena CIERRA LAS SESIONES de esa
 * persona (el backend revoca sus refresh tokens), pero su access token sigue
 * valido hasta caducar —hasta 15 minutos—. La pantalla tiene que decirlo: quien
 * desactiva a alguien no debe creer que lo expulsa en el acto.
 */

/** Filas por pagina de la tabla de cuentas. */
export const TAMANO_PAGINA_CUENTAS = 20;

export interface FiltroDeCuentas {
  readonly texto?: string;
  readonly rol?: RolUsuario;
  readonly activo?: boolean;
  /** Solo cuentas sin perfil de paciente, odontologo ni recepcionista. */
  readonly sinPerfil?: boolean;
  readonly pagina?: number;
  readonly tamanoPagina?: number;
}

function consulta(filtro: FiltroDeCuentas): string {
  const parametros: Record<string, string | number | boolean | undefined> = {
    texto: filtro.texto,
    rol: filtro.rol,
    activo: filtro.activo,
    sinPerfil: filtro.sinPerfil,
    pagina: filtro.pagina ?? 1,
    tamanoPagina: filtro.tamanoPagina ?? TAMANO_PAGINA_CUENTAS,
  };
  return `?${Object.entries(parametros)
    .filter(([, valor]) => valor !== undefined && valor !== '')
    .map(
      ([clave, valor]) =>
        `${encodeURIComponent(clave)}=${encodeURIComponent(String(valor))}`,
    )
    .join('&')}`;
}

export const listarUsuarios = (
  filtro: FiltroDeCuentas,
  signal?: AbortSignal,
): Promise<PaginaRespuesta<UsuarioCuenta>> =>
  api.get<PaginaRespuesta<UsuarioCuenta>>(`/usuarios${consulta(filtro)}`, signal);

/** Alta de cuenta. 409 si el correo ya existe; 400 si la contrasena no cumple la politica. */
export const crearUsuario = (cuerpo: CrearUsuario): Promise<UsuarioCuenta> =>
  api.post<UsuarioCuenta>('/usuarios', cuerpo);

/** 403 sobre la propia cuenta o si dejaria la clinica sin SUPERADMIN activo. */
export const cambiarRolUsuario = (
  id: string,
  rol: RolUsuario,
): Promise<UsuarioCuenta> =>
  api.patch<UsuarioCuenta>(`/usuarios/${id}/rol`, { rol });

/** 403 sobre la propia cuenta o si dejaria la clinica sin SUPERADMIN activo. */
export const cambiarEstadoUsuario = (
  id: string,
  activo: boolean,
): Promise<UsuarioCuenta> =>
  api.patch<UsuarioCuenta>(`/usuarios/${id}/estado`, { activo });

/** Contrasena asignada por administracion. Levanta el bloqueo. 403 sobre la propia cuenta. */
export const restablecerPasswordUsuario = (
  id: string,
  password: string,
): Promise<UsuarioCuenta> =>
  api.patch<UsuarioCuenta>(`/usuarios/${id}/password`, { password });
