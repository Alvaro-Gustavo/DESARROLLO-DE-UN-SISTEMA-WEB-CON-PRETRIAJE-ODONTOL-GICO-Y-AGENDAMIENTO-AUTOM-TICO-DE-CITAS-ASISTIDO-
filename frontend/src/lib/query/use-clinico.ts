'use client';

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from 'sonner';

import {
  anotarPieza,
  consultarOdontograma,
  listarHistorial,
  obtenerPerfilActual,
  registrarFicha,
  TAMANO_PAGINA_LINEA_DE_TIEMPO,
} from '@/lib/api/clinico';
import { obtenerPaciente } from '@/lib/api/recepcion';
import { mensajeParaUsuario } from '@/lib/http/errores';
import { claves } from '@/lib/query/claves';
import type {
  RegistrarEstadoPieza,
  RegistrarFichaClinica,
  RolUsuario,
} from '@/types/api';

/**
 * Estado de servidor del historial clinico y el odontograma.
 *
 * NINGUNA MUTACION DE ESTE MODULO ES OPTIMISTA, y es la decision mas facil de
 * justificar de todo el frontend: lo que se escribe aqui **no se puede
 * deshacer**. Los triggers de `fichas_clinicas` y `odontograma_piezas` rechazan
 * `UPDATE`, `DELETE` y `TRUNCATE` con SQLSTATE 23001.
 *
 * Anticipar visualmente un acto clinico que despues no se registro dejaria al
 * odontologo creyendo que documento algo que no consta — y en un historial
 * medico eso no es una molestia de interfaz, es un problema de responsabilidad
 * profesional. Se espera la confirmacion del servidor, siempre.
 */

/** Roles con acceso clinico, exactamente los del backend. */
const ROLES_CON_ACCESO_CLINICO: readonly RolUsuario[] = [
  'SUPERADMIN',
  'ODONTOLOGO',
];

export const tieneAccesoClinico = (rol: RolUsuario | undefined): boolean =>
  rol !== undefined && ROLES_CON_ACCESO_CLINICO.includes(rol);

/** SUPERADMIN entra en modo auditoria: lee todo, no firma nada. */
export const esAuditor = (rol: RolUsuario | undefined): boolean =>
  rol === 'SUPERADMIN';

export const puedeFirmarActoClinico = (rol: RolUsuario | undefined): boolean =>
  rol === 'ODONTOLOGO';

/**
 * Identidad del usuario.
 *
 * `staleTime: Infinity` porque el rol de una sesion no cambia mientras dura la
 * sesion. Si cambiara, el backend lo rechazaria de todos modos: esta consulta
 * decide que se PINTA, no que se autoriza.
 */
export function usePerfilActual() {
  return useQuery({
    queryKey: claves.perfilActual,
    queryFn: ({ signal }) => obtenerPerfilActual(signal),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/**
 * Historial de actos clinicos, paginado.
 *
 * El alcance lo decide el backend desde el token: un odontologo recibe solo las
 * fichas que firmo. No hay parametro que lo cambie, y por eso tampoco hay un
 * filtro de doctor en esta pantalla.
 */
export function useHistorialClinico(
  pacienteId: string | undefined,
  pagina: number,
) {
  return useQuery({
    queryKey: claves.historialClinico(pacienteId ?? 'sin-paciente', pagina),
    queryFn: ({ signal }) => listarHistorial(pacienteId!, pagina, signal),
    enabled: pacienteId !== undefined && pacienteId.length > 0,
    /**
     * 60 s. Un historial clinico es append-only: lo que ya se leyo **no puede
     * haber cambiado**, solo pueden haberse anadido actos nuevos. Es el dato
     * mas estable del sistema, y refrescarlo cada treinta segundos seria pedir
     * de nuevo algo que por construccion es identico.
     */
    staleTime: 60_000,
    placeholderData: (anterior) => anterior,
  });
}

export function useOdontograma(pacienteId: string | undefined) {
  return useQuery({
    queryKey: claves.odontograma(pacienteId ?? 'sin-paciente'),
    queryFn: ({ signal }) => consultarOdontograma(pacienteId!, signal),
    enabled: pacienteId !== undefined && pacienteId.length > 0,
    staleTime: 60_000,
  });
}

/**
 * Firma de un acto clinico.
 *
 * Invalida el historial —hay una ficha mas— pero **no** el odontograma: una
 * ficha recien creada todavia no tiene anotaciones de piezas, asi que el mapa de
 * la dentadura no ha cambiado. Invalidar de mas obligaria a una lectura inutil
 * del dato mas caro de la pantalla.
 */
export function useRegistrarFicha(pacienteId: string | undefined) {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: (cuerpo: RegistrarFichaClinica) => registrarFicha(cuerpo),

    onSuccess: () => {
      toast.success('Acto clinico registrado', {
        description: 'Queda asentado de forma definitiva en el historial.',
      });
    },

    onError: (error: unknown) => {
      toast.error('No se pudo registrar el acto clinico', {
        description: mensajeParaUsuario(error),
      });
    },

    onSettled: () => {
      if (pacienteId === undefined) {
        return;
      }
      // Se invalida por prefijo: todas las paginas del historial de ese
      // paciente, no solo la que se esta mirando. Un acto nuevo entra el
      // primero y desplaza el contenido de todas las demas.
      void clienteDeConsultas.invalidateQueries({
        queryKey: ['fichas-clinicas', pacienteId],
      });
    },
  });
}

export interface AnotacionDePieza {
  readonly fichaClinicaId: string;
  readonly cuerpo: RegistrarEstadoPieza;
}

/**
 * Anotacion del estado de una pieza.
 *
 * Aqui SI se invalida el odontograma, que es justo lo que cambia: el consolidado
 * toma como vigente la anotacion mas reciente de cada pieza. El historial
 * tambien, porque el detalle de la ficha muestra sus anotaciones.
 */
export function useAnotarPieza(pacienteId: string | undefined) {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: ({ fichaClinicaId, cuerpo }: AnotacionDePieza) =>
      anotarPieza(fichaClinicaId, cuerpo),

    onSuccess: (pieza) => {
      toast.success(`Pieza ${pieza.numeroPieza} anotada`, {
        description:
          'Es un registro nuevo en el historial: no sustituye a la anotacion anterior.',
      });
    },

    onError: (error: unknown) => {
      toast.error('No se pudo anotar la pieza', {
        description: mensajeParaUsuario(error),
      });
    },

    onSettled: () => {
      if (pacienteId === undefined) {
        return;
      }
      void clienteDeConsultas.invalidateQueries({
        queryKey: claves.odontograma(pacienteId),
      });
      void clienteDeConsultas.invalidateQueries({
        queryKey: ['fichas-clinicas', pacienteId],
      });
    },
  });
}

/**
 * El historial completo de un paciente para la linea de tiempo, pagina a pagina
 * hacia atras.
 *
 * `useInfiniteQuery` y no `useHistorialClinico`: la linea de tiempo ACUMULA las
 * consultas anteriores debajo de las recientes en vez de sustituir una pagina por
 * otra, que es lo que un reporte impreso necesita. Comparte el criterio de
 * frescura del historial —es append-only—.
 */
export function useLineaDeTiempoClinica(pacienteId: string) {
  return useInfiniteQuery({
    queryKey: ['fichas-clinicas', 'linea-de-tiempo', pacienteId] as const,
    queryFn: ({ pageParam, signal }) =>
      listarHistorial(
        pacienteId,
        pageParam,
        signal,
        TAMANO_PAGINA_LINEA_DE_TIEMPO,
      ),
    initialPageParam: 1,
    getNextPageParam: (ultima) =>
      ultima.pagina < ultima.totalPaginas ? ultima.pagina + 1 : undefined,
    enabled: pacienteId.length > 0,
    staleTime: 60_000,
  });
}

/** Ficha de padron del paciente, para la cabecera del reporte. */
export function usePacienteDelHistorial(pacienteId: string) {
  return useQuery({
    queryKey: claves.paciente(pacienteId),
    queryFn: ({ signal }) => obtenerPaciente(pacienteId, signal),
    enabled: pacienteId.length > 0,
    staleTime: 5 * 60_000,
    retry: false,
  });
}
