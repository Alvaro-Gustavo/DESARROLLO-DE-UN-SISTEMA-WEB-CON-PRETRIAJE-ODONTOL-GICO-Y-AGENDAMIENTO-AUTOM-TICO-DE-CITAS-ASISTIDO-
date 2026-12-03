'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import {
  listarMisReprogramaciones,
  listarReprogramacionesPendientes,
  resolverReprogramacion,
  solicitarReprogramacion,
} from '@/lib/api/reprogramaciones';
import { aClaveDeDia } from '@/lib/fecha';
import { ErrorDeApi, mensajeParaUsuario } from '@/lib/http/errores';
import { claves } from '@/lib/query/claves';
import type { ResolverReprogramacion } from '@/types/api';

/**
 * Estado de servidor del tramite de reprogramacion (RN-12, RN-13).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * NINGUNA DE LAS DOS MUTACIONES ES OPTIMISTA, Y NO ES EL MISMO MOTIVO
 * ────────────────────────────────────────────────────────────────────────────
 *
 *   SOLICITAR   no hay nada que anticipar. La solicitud es una fila nueva en una
 *               tabla que esta pantalla no puede consultar —el backend no publica
 *               ningun `GET` para el rol PACIENTE—, y la cita NO cambia de estado
 *               al pedirla. No hay estado local que adelantar: solo el aviso.
 *
 *   RESOLVER    el rechazo es ESPERABLE, no excepcional. Aprobar puede fallar
 *               porque la franja acaba de ocuparse, porque otra recepcionista
 *               resolvio el mismo tramite, o porque el contador de RN-13 subio
 *               mientras el tramite esperaba. Pintar la fila como resuelta y
 *               devolverla medio segundo despues haria creer a recepcion que ya
 *               llamo al paciente con una fecha que no quedo.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * TRES INVALIDACIONES AL APROBAR, Y LA TERCERA ES LA QUE SE OLVIDARIA
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Aprobar no mueve una cita: CANCELA la original y CREA una sucesora encadenada.
 * Eso toca tres cosas distintas en la cache:
 *
 *   1. La bandeja, porque el tramite ya no esta pendiente.
 *   2. La agenda del dia NUEVO, donde aparece la sucesora.
 *   3. LA AGENDA DEL DIA VIEJO, donde la original acaba de quedar CANCELADA.
 *
 * Sin la tercera, recepcion aprobaria un traslado y seguiria viendo la cita en
 * su hora antigua como si siguiera en pie — el peor de los tres olvidos, porque
 * parece que no paso nada.
 */

// ---------------------------------------------------------------------------
// Lectura: la bandeja de recepcion
// ---------------------------------------------------------------------------

/**
 * Cuantos tramites por pagina.
 *
 * Veinte, el mismo tamaño que el padron. La bandeja de una clinica con tres
 * odontologos no deberia tener veinte tramites abiertos nunca; si los tiene, el
 * problema no es la paginacion.
 */
export const TAMANO_PAGINA_BANDEJA = 20;

/**
 * Los tramites pendientes.
 *
 * `staleTime` CORTO —30 s, el mismo que la agenda— porque es un dato compartido:
 * dos recepcionistas pueden estar mirando esta misma bandeja, y una resolucion
 * hecha en el otro puesto deja esta lista mintiendo. No es grave, porque
 * resolver un tramite ya resuelto responde 409 y se explica; pero cuanto antes
 * desaparezca la fila, menos llamadas duplicadas al odontologo.
 *
 * `placeholderData` conserva la pagina anterior mientras llega la siguiente, para
 * que pasar de pagina no deje la tabla en blanco.
 */
export function useReprogramacionesPendientes(pagina = 1) {
  return useQuery({
    queryKey: claves.reprogramacionesPendientes(pagina),
    queryFn: ({ signal }) =>
      listarReprogramacionesPendientes(pagina, TAMANO_PAGINA_BANDEJA, signal),
    staleTime: 30_000,
    placeholderData: (anterior) => anterior,
  });
}

// ---------------------------------------------------------------------------
// Escritura: la solicitud del paciente
// ---------------------------------------------------------------------------

/**
 * Traduce los errores de la solicitud, que llegan de dos formas distintas.
 *
 * ESTO ES LO QUE HAY QUE ENTENDER ANTES DE TOCARLO: el filtro global del backend
 * deja pasar el mensaje de dominio de los **403** y los **503**, y sustituye el de
 * los 400, 404 y 409 por un texto de categoria. Asi que:
 *
 *   403  llega ya explicado —«faltan menos de 24 horas», «ya se reprogramo 2
 *        veces»— y NO se toca. Reescribirlo aqui taparia el unico caso en que el
 *        servidor dice algo util, incluido el limite de RN-13 que el cliente no
 *        puede evaluar porque `CitaRespuesta` no trae `vecesReprogramada`.
 *
 *   409  llega como «La operacion entra en conflicto con el estado actual del
 *        recurso», y tiene DOS causas posibles que el paciente no puede
 *        distinguir ni le hace falta: ya tiene una solicitud abierta para esa
 *        cita (`idx_solicitud_reprog_una_pendiente`), o la cita dejo de ser
 *        reprogramable mientras el portal la tenia cacheada. El texto cubre las
 *        dos sin afirmar cual fue, porque afirmarlo seria adivinar.
 *
 *   404  es la cita que no existe **o que no es suya**, indistinguibles a
 *        proposito (ASVS V4.1.1). El texto no insinua la segunda.
 */
export function mensajeDeSolicitud(error: unknown): string {
  if (error instanceof ErrorDeApi && error.status === 409) {
    return (
      'No se pudo abrir el tramite. Puede que ya tenga una solicitud en curso ' +
      'para esta cita, o que la cita haya cambiado de estado. Recargue la pagina ' +
      'para ver como esta.'
    );
  }

  if (error instanceof ErrorDeApi && error.status === 404) {
    return 'Esa cita ya no esta disponible. Recargue la pagina.';
  }

  return mensajeParaUsuario(error);
}

/**
 * El paciente pide mover su cita.
 *
 * NO INVALIDA NADA, y la ausencia es correcta: la cita no cambia al solicitar
 * —sigue AGENDADA o CONFIRMADA hasta que recepcion resuelva— y no existe
 * consulta de solicitudes para este rol. Invalidar «mis citas» dispararia una
 * peticion que devolveria exactamente lo mismo.
 *
 * LO QUE SI DEVUELVE ES EL IDENTIFICADOR DEL TRAMITE, que el portal guarda en
 * memoria para poder decir «ya enviada» en el boton de esa cita durante el resto
 * de la sesion. Es informacion de sesion, no estado de servidor, y esta declarada
 * como tal donde se usa.
 */
/**
 * Las solicitudes del paciente con su estado real. Sustituye a la memoria de
 * pestana que el portal usaba antes, que se perdia al recargar.
 */
export function useMisReprogramaciones() {
  return useQuery({
    queryKey: claves.misReprogramaciones(),
    queryFn: ({ signal }) => listarMisReprogramaciones(signal),
    staleTime: 30_000,
  });
}

export function useSolicitarReprogramacion() {
  const cliente = useQueryClient();

  return useMutation({
    mutationFn: ({ citaId, motivo }: { citaId: string; motivo: string }) =>
      solicitarReprogramacion(citaId, motivo),

    onSuccess: () => {
      void cliente.invalidateQueries({ queryKey: claves.misReprogramaciones() });
      toast.success('Solicitud enviada', {
        description:
          'Recepcion la revisara y le llamara para acordar la nueva fecha. Su cita actual sigue en pie mientras tanto.',
      });
    },

    onError: (error: unknown) => {
      toast.error('No se pudo enviar la solicitud', {
        description: mensajeDeSolicitud(error),
      });
    },
  });
}

// ---------------------------------------------------------------------------
// Escritura: la resolucion de recepcion
// ---------------------------------------------------------------------------

/**
 * Traduce el 409 de la resolucion, que tiene TRES causas y una sola redaccion.
 *
 * El filtro del backend genericiza el mensaje, asi que no se puede saber cual de
 * las tres fue. Lo que SI se sabe es que decision se envio, y eso basta para
 * acertar con la causa dominante de cada una:
 *
 *   APROBANDO   lo normal es que la franja acabe de ocuparse. Las otras dos
 *               —tramite ya resuelto en otro puesto, o cruce de concurrencia en
 *               la agenda del mismo odontologo— llevan a la misma accion:
 *               recargar y mirar como quedo.
 *   RECHAZANDO  no hay franja que ocupar, asi que solo queda una causa real: el
 *               tramite ya lo resolvio alguien. Decir «elija otra hora» aqui
 *               seria un consejo absurdo.
 *
 * EL 403 NO SE TOCA: es RN-13 contandole a recepcion que esa cita ya se movio el
 * maximo de veces, con su mensaje de dominio intacto. Es el caso que justifica
 * revalidar el limite al resolver y no solo al solicitar: el contador puede subir
 * mientras el tramite espera en la bandeja.
 */
export function mensajeDeResolucion(
  error: unknown,
  decision: ResolverReprogramacion['decision'],
): string {
  if (error instanceof ErrorDeApi && error.status === 409) {
    return decision === 'APROBADA'
      ? 'No se pudo asentar esa franja: puede que acabe de ocuparse, o que otro puesto ya haya resuelto esta solicitud. Recargue la bandeja y la agenda del dia antes de volver a intentarlo.'
      : 'Esta solicitud ya fue resuelta desde otro puesto. Recargue la bandeja.';
  }

  if (error instanceof ErrorDeApi && error.status === 404) {
    return 'Esa solicitud ya no esta en la bandeja. Recargue la lista.';
  }

  return mensajeParaUsuario(error);
}

/**
 * Recepcion aprueba o rechaza.
 *
 * `citaOriginalInicio` NO VIAJA AL SERVIDOR: lo recibe esta mutacion para poder
 * invalidar la agenda del dia VIEJO, donde la cita original acaba de quedar
 * CANCELADA. Es el dato que la respuesta no trae y sin el la invalidacion seria
 * incompleta — ver la cabecera del archivo.
 */
export function useResolverReprogramacion() {
  const cliente = useQueryClient();

  return useMutation({
    mutationFn: ({
      solicitudId,
      cuerpo,
    }: {
      solicitudId: string;
      cuerpo: ResolverReprogramacion;
      /** Inicio de la cita de origen, para invalidar su dia. No se envia. */
      citaOriginalInicio: string;
    }) => resolverReprogramacion(solicitudId, cuerpo),

    onSuccess: (resultado, variables) => {
      // La bandeja entera, por prefijo: la fila sale de ella y las paginas
      // siguientes se recolocan, asi que acertar la pagina exacta no sirve.
      void cliente.invalidateQueries({ queryKey: claves.reprogramaciones() });

      // El dia VIEJO: la cita de origen quedo CANCELADA.
      void cliente.invalidateQueries({
        queryKey: claves.agendaDelDia(
          aClaveDeDia(new Date(variables.citaOriginalInicio)),
        ),
      });

      if (variables.cuerpo.decision === 'RECHAZADA') {
        toast.success('Solicitud rechazada', {
          description:
            'La cita queda como estaba. El motivo de cierre quedo registrado en el tramite.',
        });
        return;
      }

      // El dia NUEVO: ahi aparece la cita sucesora.
      if (variables.cuerpo.fechaHoraInicio !== undefined) {
        void cliente.invalidateQueries({
          queryKey: claves.agendaDelDia(
            aClaveDeDia(new Date(variables.cuerpo.fechaHoraInicio)),
          ),
        });
      }

      /*
        SE DICE QUE LA CITA ANTERIOR QUEDO CANCELADA, y no es un detalle tecnico
        filtrado a la interfaz: recepcion va a mirar la agenda, y si no se le
        advierte interpretara la cancelacion del origen como que algo fallo. El
        traslado es exactamente eso — una cancelada y una nueva encadenada—.
      */
      toast.success('Reprogramacion aprobada', {
        description:
          resultado.citaNuevaId === null
            ? 'La cita se movio a la nueva franja.'
            : 'Se creo la cita en la nueva franja y la anterior quedo cancelada. El adelanto ya pagado sigue vigente: no hay que volver a cobrarlo.',
      });
    },

    onError: (error: unknown, variables) => {
      toast.error('No se pudo resolver la solicitud', {
        description: mensajeDeResolucion(error, variables.cuerpo.decision),
      });
    },
  });
}
