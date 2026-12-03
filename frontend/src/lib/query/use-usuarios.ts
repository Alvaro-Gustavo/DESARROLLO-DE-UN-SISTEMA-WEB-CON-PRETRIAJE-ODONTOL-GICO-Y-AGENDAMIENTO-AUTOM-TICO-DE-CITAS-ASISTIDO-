'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import {
  cambiarEstadoUsuario,
  cambiarRolUsuario,
  crearUsuario,
  listarUsuarios,
  restablecerPasswordUsuario,
} from '@/lib/api/usuarios';
import { TAMANO_PAGINA_MAXIMO } from '@/lib/api/padron';
import { ErrorDeApi, mensajeParaUsuario } from '@/lib/http/errores';
import { claves } from '@/lib/query/claves';
import type { CrearUsuario, RolUsuario } from '@/types/api';

/**
 * Estado de servidor de la administracion de cuentas.
 *
 * NINGUNA ESCRITURA ES OPTIMISTA. Las cuatro pueden fallar por reglas que solo
 * conoce el servidor —correo repetido, ultimo SUPERADMIN activo— y pintar un rol
 * o un estado que dos segundos despues se revierte haria creer al administrador
 * que retiro un acceso que sigue abierto. Se espera la respuesta.
 */

export interface FiltroDeTabla {
  readonly texto: string;
  /** '' = todos. */
  readonly rol: RolUsuario | '';
  /** '' = todos, 'true' = activas, 'false' = desactivadas. */
  readonly activo: '' | 'true' | 'false';
  readonly pagina: number;
}

export function useUsuarios(filtro: FiltroDeTabla) {
  const texto = filtro.texto.trim();

  return useQuery({
    queryKey: claves.usuarios({ ...filtro, texto }),
    queryFn: ({ signal }) =>
      listarUsuarios(
        {
          texto,
          rol: filtro.rol === '' ? undefined : filtro.rol,
          activo: filtro.activo === '' ? undefined : filtro.activo === 'true',
          pagina: filtro.pagina,
        },
        signal,
      ),
    staleTime: 30_000,
    // Conserva la pagina anterior mientras llega la nueva: sin esto la tabla se
    // vacia en cada tecla del buscador.
    placeholderData: (anterior) => anterior,
    retry: (intentos, error) =>
      error instanceof ErrorDeApi && error.status === 403 ? false : intentos < 2,
  });
}

/**
 * Cuentas de un rol que todavia no tienen perfil, para el selector del alta de
 * paciente o de recepcionista.
 *
 * `habilitado` porque solo SUPERADMIN puede listar cuentas: una recepcionista que
 * abre el alta de paciente dispararia un 403 seguro en cada apertura. Se trae
 * una pagina maxima (100) y se avisa si hay mas, en vez de paginar un <select>.
 */
export function useCuentasSinPerfil(rol: RolUsuario, habilitado: boolean) {
  return useQuery({
    queryKey: claves.cuentasSinPerfil(rol),
    queryFn: ({ signal }) =>
      listarUsuarios(
        {
          rol,
          activo: true,
          sinPerfil: true,
          tamanoPagina: TAMANO_PAGINA_MAXIMO,
        },
        signal,
      ),
    enabled: habilitado,
    staleTime: 30_000,
  });
}

/**
 * El 409 del alta llega con el mensaje generico del filtro global, que no dice
 * que choco. Aqui se sabe: lo unico UNIQUE en una cuenta nueva es el correo.
 */
export function mensajeDeAltaDeCuenta(error: unknown): string {
  if (error instanceof ErrorDeApi && error.status === 409) {
    return 'Ya existe una cuenta con ese correo.';
  }
  return mensajeParaUsuario(error);
}

/** Invalida tabla y selectores: comparten el prefijo `usuarios`. */
function useInvalidarCuentas() {
  const clienteDeConsultas = useQueryClient();
  return () =>
    void clienteDeConsultas.invalidateQueries({ queryKey: ['usuarios'] });
}

export function useCrearUsuario() {
  const invalidar = useInvalidarCuentas();

  return useMutation({
    mutationFn: (cuerpo: CrearUsuario) => crearUsuario(cuerpo),
    onSuccess: (cuenta) => {
      toast.success('Cuenta creada', { description: cuenta.email });
    },
    onError: (error: unknown) => {
      toast.error('No se pudo crear la cuenta', {
        description: mensajeDeAltaDeCuenta(error),
      });
    },
    onSettled: invalidar,
  });
}

export function useCambiarRolUsuario() {
  const invalidar = useInvalidarCuentas();

  return useMutation({
    mutationFn: ({ id, rol }: { id: string; rol: RolUsuario }) =>
      cambiarRolUsuario(id, rol),
    onSuccess: (cuenta) => {
      toast.success('Rol actualizado', {
        description: `${cuenta.email} ahora es ${cuenta.rol}. Sus sesiones se cerraron.`,
      });
    },
    onError: (error: unknown) => {
      // El 403 trae un mensaje accionable del backend (cuenta propia, ultimo
      // administrador): se muestra tal cual.
      toast.error('No se pudo cambiar el rol', {
        description: mensajeParaUsuario(error),
      });
    },
    onSettled: invalidar,
  });
}

export function useCambiarEstadoUsuario() {
  const invalidar = useInvalidarCuentas();

  return useMutation({
    mutationFn: ({ id, activo }: { id: string; activo: boolean }) =>
      cambiarEstadoUsuario(id, activo),
    onSuccess: (cuenta) => {
      toast.success(cuenta.activo ? 'Cuenta reactivada' : 'Cuenta desactivada', {
        description: cuenta.email,
      });
    },
    onError: (error: unknown) => {
      toast.error('No se pudo cambiar el estado', {
        description: mensajeParaUsuario(error),
      });
    },
    onSettled: invalidar,
  });
}

export function useRestablecerPasswordUsuario() {
  const invalidar = useInvalidarCuentas();

  return useMutation({
    mutationFn: ({ id, password }: { id: string; password: string }) =>
      restablecerPasswordUsuario(id, password),
    onSuccess: (cuenta) => {
      toast.success('Contrasena asignada', {
        description: `${cuenta.email}. Comuniquesela por un canal seguro; sus sesiones se cerraron.`,
      });
    },
    onError: (error: unknown) => {
      toast.error('No se pudo asignar la contrasena', {
        description: mensajeParaUsuario(error),
      });
    },
    onSettled: invalidar,
  });
}
