import { api } from '@/lib/http/cliente';
import type { AltaDeMfa, ConfirmacionDeMfa } from '@/types/api';

/**
 * Verificacion en dos pasos (TOTP) del personal. Las tres rutas exigen sesion
 * y un rol de personal; el backend responde 403 a un paciente.
 */

export const estadoDeMfa = (signal?: AbortSignal): Promise<{ activo: boolean }> =>
  api.get<{ activo: boolean }>('/auth/mfa/estado', signal);

/** Paso 1: secreto nuevo como QR. Repetirlo invalida el QR anterior. */
export const iniciarAltaDeMfa = (): Promise<AltaDeMfa> =>
  api.post<AltaDeMfa>('/auth/mfa/activar');

/** Paso 2: el primer codigo activa el MFA y devuelve los de recuperacion. */
export const confirmarAltaDeMfa = (codigo: string): Promise<ConfirmacionDeMfa> =>
  api.post<ConfirmacionDeMfa>('/auth/mfa/confirmar', { codigo });
