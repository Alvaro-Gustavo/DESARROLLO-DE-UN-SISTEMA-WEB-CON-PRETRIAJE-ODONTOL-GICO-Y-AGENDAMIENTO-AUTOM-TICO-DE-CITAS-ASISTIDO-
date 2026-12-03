import { api } from '@/lib/http/cliente';
import type {
  CredencialesLogin,
  LoginRespuesta,
  PerfilRespuesta,
  RolUsuario,
} from '@/types/api';

/**
 * Operaciones de sesion.
 *
 * El `accessToken` que devuelve `/auth/login` NO se guarda en ninguna parte.
 * Viene en el cuerpo para igualar el contrato de `/auth/refresh`, pero el canal
 * real es la cookie `HttpOnly` que el backend emite en la misma respuesta.
 * Guardarlo en `localStorage` lo pondria al alcance de un XSS, que es
 * exactamente lo que `HttpOnly` evita: seria tirar la proteccion a cambio de
 * nada.
 */

/**
 * Primer paso del login. Devuelve `'MFA_REQUERIDO'` si la cuenta tiene
 * verificacion en dos pasos: la contrasena era correcta pero aun no hay sesion,
 * y la pantalla tiene que pedir el codigo (`verificarSegundoFactor`).
 */
export async function iniciarSesion(
  credenciales: CredencialesLogin,
): Promise<'SESION' | 'MFA_REQUERIDO'> {
  const respuesta = await api.post<LoginRespuesta>('/auth/login', credenciales);

  if ('mfaRequerido' in respuesta) {
    return 'MFA_REQUERIDO';
  }

  // Se consulta el perfil en vez de deducir el rol del token: el token es
  // opaco para el cliente por diseno, y decodificarlo en el navegador seria
  // confiar en un dato que no se ha verificado. Tambien confirma que la cookie
  // de sesion quedo escrita.
  await api.get<PerfilRespuesta>('/perfil');
  return 'SESION';
}

/**
 * Segundo paso: los seis digitos de la aplicacion autenticadora, o un codigo
 * de recuperacion. El token intermedio viaja solo en su cookie HttpOnly; aqui
 * no se ve.
 */
export async function verificarSegundoFactor(codigo: string): Promise<void> {
  await api.post<{ accessToken: string }>('/auth/mfa/verificar', { codigo });
}

export async function cerrarSesion(): Promise<void> {
  await api.post<void>('/auth/logout');
}

export function obtenerPerfil(signal?: AbortSignal): Promise<PerfilRespuesta> {
  return api.get<PerfilRespuesta>('/perfil', signal);
}

/**
 * Pantalla de inicio de cada rol.
 *
 * Es solo navegacion: quien autoriza es el backend, en sus guards y otra vez en
 * cada caso de uso. Si esta tabla se equivocara, el usuario veria una pantalla
 * que igualmente llegaria vacia con un 403 — molesto, pero no una brecha.
 */
const INICIO_POR_ROL: Readonly<Record<RolUsuario, string>> = {
  SUPERADMIN: '/admin',
  RECEPCIONISTA: '/recepcion',
  ODONTOLOGO: '/odontologo',
  PACIENTE: '/portal-paciente',
};

export function rutaInicialPara(rol: RolUsuario): string {
  return INICIO_POR_ROL[rol];
}
