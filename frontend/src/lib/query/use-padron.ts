'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import {
  actualizarPaciente,
  crearPaciente,
  crearRecepcionista,
  eliminarRecepcionista,
  listarPacientes,
  listarRecepcionistas,
} from '@/lib/api/padron';
import { ErrorDeApi, mensajeParaUsuario } from '@/lib/http/errores';
import { claves } from '@/lib/query/claves';
import { PATRON_UUID_V4 } from '@/lib/validacion/paciente';
import type {
  ActualizarPaciente,
  CrearPaciente,
  CrearRecepcionista,
} from '@/types/api';

/**
 * Estado de servidor del padron y del directorio de recepcion.
 *
 * NINGUNA ESCRITURA ES OPTIMISTA, y el criterio es distinto del de la caja.
 * Alli el motivo era la inmutabilidad del ledger; aqui es que **las tres
 * escrituras fallan de forma esperable, no excepcional**:
 *
 *   POST paciente       -> el `usuarioId` puede no existir, o ya tener ficha.
 *   POST recepcionista  -> lo mismo, y ademas exige SUPERADMIN.
 *   DELETE recepcionista-> exige SUPERADMIN.
 *
 * Pintar una fila que desaparece dos segundos despues haria creer al mostrador
 * que dio de alta a alguien que no existe. La invalidacion posterior es la que
 * trae la fila con los campos que decide el servidor —`id`, `creadoEn`, `edad`,
 * `esMenorDeEdad`—, que el cliente no puede deducir.
 */

export function usePadron(texto: string, pagina: number) {
  const termino = texto.trim();

  return useQuery({
    queryKey: claves.padron(termino, pagina),
    queryFn: ({ signal }) =>
      listarPacientes({ texto: termino, pagina }, signal),
    /**
     * 60 s. El padron cambia mucho menos que la agenda —un alta al dia, no una
     * cada pocos minutos— asi que no compensa revalidarlo tan a menudo.
     */
    staleTime: 60_000,
    /**
     * Conserva la pagina anterior mientras llega la nueva. Sin esto, teclear en
     * el buscador o pasar de pagina vacia la tabla a blanco entre peticiones y
     * la lista da un salto en cada tecla.
     */
    placeholderData: (anterior) => anterior,
  });
}

/**
 * Traduce el 409 del alta de paciente, que llega generico.
 *
 * El filtro global del backend sustituye el mensaje por uno de categoria —«la
 * operacion entra en conflicto con el estado actual del recurso»— para no
 * filtrar detalles internos. Correcto como politica y opaco en un mostrador.
 *
 * Aqui NO se inventa nada: esta pantalla sabe que el conflicto vino de intentar
 * colgar una ficha de una cuenta, que es contexto que el backend no tiene. Es el
 * mismo recurso que `mensajeDeAgendamiento` usa para el solapamiento de citas.
 */
export function mensajeDeAltaDePaciente(error: unknown): string {
  if (error instanceof ErrorDeApi && error.status === 409) {
    return 'Esa cuenta ya tiene una ficha de paciente. Busquela en el padron en lugar de crear otra.';
  }
  if (error instanceof ErrorDeApi && error.status === 404) {
    return 'No existe ninguna cuenta con ese identificador. La cuenta debe crearse antes que la ficha, en el panel de Administracion.';
  }
  return mensajeParaUsuario(error);
}

export function useCrearPaciente() {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: (cuerpo: CrearPaciente) => crearPaciente(cuerpo),

    onSuccess: (paciente) => {
      toast.success('Paciente registrado', {
        description: `${paciente.nombreCompleto}, ${paciente.edad} anos.`,
      });
    },

    onError: (error: unknown) => {
      toast.error('No se pudo registrar al paciente', {
        description: mensajeDeAltaDePaciente(error),
      });
    },

    onSettled: () => {
      // Se invalida el prefijo entero —no una pagina concreta— porque un alta
      // desplaza filas entre paginas y no se sabe en cual cayo la nueva.
      void clienteDeConsultas.invalidateQueries({ queryKey: ['pacientes'] });
    },
  });
}

/**
 * Traduce el 400 que devuelve el backend cuando el identificador de la ficha no
 * es un UUID **versión 4**.
 *
 * NO ES UN CASO HIPOTETICO. Ocurrió la primera vez que el padrón se usó desde el
 * navegador, el 2026-09-21: `PATCH /pacientes/44444444-4444-4444-4444-444444444444`
 * respondió 400 cinco veces seguidas y la pantalla sólo sabía decir «no se
 * pudieron actualizar los datos».
 *
 * La causa está en el dato, no en la petición. Ese identificador **parece** un
 * UUID y no lo es: el dígito de versión es correcto, pero el de variante —el
 * primero del cuarto grupo— vale `4` cuando sólo admite `8`, `9`, `a` o `b`. El
 * `ParseUUIDPipe({ version: '4' })` del controlador lo rechaza antes de que la
 * petición llegue a ningún caso de uso, así que el cuerpo enviado es irrelevante:
 * la ficha no se puede corregir por la API mientras conserve ese identificador.
 *
 * Se distingue del 400 ordinario —el que produce un campo mal formado— mirando
 * el identificador **en el cliente**, que es donde se sabe cuál se envió. El
 * backend no puede dar esta explicación porque no debe revelar por qué falló una
 * validación (ASVS V7.4.1), y un mostrador no puede actuar sobre «Bad Request».
 */
export function mensajeDeRectificacion(error: unknown, id: string): string {
  if (
    error instanceof ErrorDeApi &&
    error.status === 400 &&
    !PATRON_UUID_V4.test(id)
  ) {
    return 'Esta ficha tiene un identificador que no es un UUID version 4, y el backend rechaza cualquier peticion que lo referencie. Es un defecto del dato sembrado, no de lo que usted escribio: la ficha no se puede corregir hasta que se regenere su identificador.';
  }
  return mensajeParaUsuario(error);
}

export function useActualizarPaciente() {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: ({ id, cambios }: { id: string; cambios: ActualizarPaciente }) =>
      actualizarPaciente(id, cambios),

    onSuccess: (paciente) => {
      toast.success('Datos actualizados', {
        description: paciente.nombreCompleto,
      });
    },

    onError: (error: unknown, variables) => {
      toast.error('No se pudieron actualizar los datos', {
        description: mensajeDeRectificacion(error, variables.id),
      });
    },

    onSettled: () => {
      void clienteDeConsultas.invalidateQueries({ queryKey: ['pacientes'] });
    },
  });
}

// ---------------------------------------------------------------------------
// Recepcionistas
// ---------------------------------------------------------------------------

/**
 * Directorio de recepcion.
 *
 * `retry: false` ante un 403. Un ODONTOLOGO no puede llamar a este endpoint y
 * reintentar tres veces un rechazo por rol no lo convierte en permiso: solo
 * retrasa el mensaje y suma peticiones que el backend audita.
 */
export function useRecepcionistas(pagina: number) {
  return useQuery({
    queryKey: claves.recepcionistas(pagina),
    queryFn: ({ signal }) => listarRecepcionistas(pagina, signal),
    staleTime: 5 * 60_000,
    retry: (intentos, error) =>
      error instanceof ErrorDeApi && error.status === 403
        ? false
        : intentos < 2,
    placeholderData: (anterior) => anterior,
  });
}

export function useCrearRecepcionista() {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: (cuerpo: CrearRecepcionista) => crearRecepcionista(cuerpo),

    onSuccess: () => {
      toast.success('Perfil de recepcion creado');
    },

    onError: (error: unknown) => {
      toast.error('No se pudo crear el perfil', {
        description: mensajeDeAltaDePaciente(error),
      });
    },

    onSettled: () => {
      void clienteDeConsultas.invalidateQueries({
        queryKey: ['recepcionistas'],
      });
    },
  });
}

/**
 * Revocacion de un perfil de recepcion.
 *
 * El aviso de exito dice lo que la operacion NO hace. No es verbosidad: el
 * backend deja `usuarios.rol` y `usuarios.activo` intactos, asi que quien revoca
 * un perfil creyendo que corta un acceso se estaria equivocando, y el unico
 * momento en que puede enterarse es este.
 */
export function useEliminarRecepcionista() {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => eliminarRecepcionista(id),

    onSuccess: () => {
      toast.success('Perfil de recepcion revocado', {
        description:
          'La cuenta de esa persona sigue activa: revocar el perfil no cierra su acceso.',
      });
    },

    onError: (error: unknown) => {
      toast.error('No se pudo revocar el perfil', {
        description: mensajeParaUsuario(error),
      });
    },

    onSettled: () => {
      void clienteDeConsultas.invalidateQueries({
        queryKey: ['recepcionistas'],
      });
    },
  });
}
