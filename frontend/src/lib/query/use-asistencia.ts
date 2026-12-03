'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import {
  autotriajarse,
  clasificarTriaje,
  confirmarDocumentacion,
  consultarFaq,
  extraerDocumentacion,
  obtenerRiesgoInasistencia,
  transcribirDictado,
} from '@/lib/api/asistencia';
import { ErrorDeApi, mensajeParaUsuario } from '@/lib/http/errores';
import { claves } from '@/lib/query/claves';
import type {
  ClasificarTriaje,
  ConfirmarDocumentacion,
  ConsultarFaq,
  ExtraerDocumentacion,
  RolUsuario,
} from '@/types/api';

/**
 * Estado de servidor del Modulo 6.
 *
 * CASI TODO SON MUTACIONES, Y LA EXCEPCION ES LA QUE EXPLICA LA REGLA. Tres de
 * las cuatro funciones cuestan dinero por llamada o escriben en un ledger
 * append-only; dos de ellas, ambas cosas. Una `useQuery` se revalida sola —al
 * recuperar el foco, al reconectar, al remontar— y cada revalidacion ahi seria
 * una factura y, en el triaje, una fila mas que nadie puede borrar. Por eso se
 * modelan como mutaciones: solo se disparan cuando alguien las llama.
 *
 * La unica `useQuery` es el riesgo de inasistencia, y precisamente porque es la
 * unica funcion del modulo que **no usa modelo de lenguaje**: es calculo
 * estadistico sobre el historial de citas. Revalidarla no cuesta nada.
 */

/** Roles que el backend admite en `POST /triaje`. */
const ROLES_CON_TRIAJE: readonly RolUsuario[] = ['SUPERADMIN', 'RECEPCIONISTA'];

export const puedeTriar = (rol: RolUsuario | undefined): boolean =>
  rol !== undefined && ROLES_CON_TRIAJE.includes(rol);

/** La documentacion asistida es solo del odontologo: firma un acto clinico. */
export const puedeDocumentar = (rol: RolUsuario | undefined): boolean =>
  rol === 'ODONTOLOGO';

/**
 * ¿El fallo es que el asistente no esta disponible?
 *
 * Merece un trato distinto del resto de errores. Un 503 de este modulo NO es una
 * averia del sistema: significa que no hay proveedor configurado o que no
 * responde, y el trabajo puede continuar sin el. Mostrarlo como "error del
 * servidor" haria que recepcion dejara de agendar creyendo que todo esta caido.
 */
export const esAsistenteNoDisponible = (error: unknown): boolean =>
  error instanceof ErrorDeApi && error.status === 503;

function avisarDelFallo(titulo: string, error: unknown): void {
  if (esAsistenteNoDisponible(error)) {
    toast.warning('El asistente no esta disponible', {
      description: mensajeParaUsuario(error),
    });
    return;
  }

  toast.error(titulo, { description: mensajeParaUsuario(error) });
}

/**
 * Clasificacion de una molestia.
 *
 * NO INVALIDA NADA NI ACTUALIZA NINGUNA CACHE. La sesion creada no aparece en
 * ningun listado de la aplicacion: se usa en el momento, y su identificador se
 * lleva al agendamiento. Invalidar la agenda seria pedir de nuevo un dato que no
 * ha cambiado, porque clasificar **no agenda**.
 */
export function useClasificarTriaje() {
  return useMutation({
    mutationFn: (cuerpo: ClasificarTriaje) => clasificarTriaje(cuerpo),

    onSuccess: (sesion) => {
      toast.success('Clasificacion orientativa lista', {
        description:
          'Es una sugerencia para agendar, no un diagnostico. Revisela antes de usarla.',
      });
      return sesion;
    },

    onError: (error: unknown) => {
      avisarDelFallo('No se pudo clasificar la molestia', error);
    },
  });
}

/**
 * Pretriaje virtual del paciente (RF-10).
 *
 * HOOK PROPIO, igual que la funcion HTTP que envuelve, y ademas con un AVISO
 * DISTINTO. `useClasificarTriaje` le dice a recepcion «revisela antes de
 * usarla», que es correcto para quien va a agendar con ella; al paciente hay que
 * decirle otra cosa —que no es un diagnostico y que no sustituye la consulta—
 * porque es quien podria tomarselo como tal.
 *
 * NO INVALIDA NADA, por el mismo motivo que el de recepcion: la sesion creada no
 * aparece en ningun listado, y el portal no puede releerla —`GET /triaje/:id`
 * esta cerrado al rol PACIENTE, porque no podria acotarse al titular sin abrir un
 * IDOR—. El resultado vive en el estado del componente.
 */
export function useAutotriaje() {
  return useMutation({
    mutationFn: (descripcion: string) => autotriajarse(descripcion),

    onError: (error: unknown) => {
      avisarDelFallo('No se pudo orientar su molestia', error);
    },
  });
}

/**
 * Transcripcion de una grabacion del dictado.
 *
 * Mutacion, como todo lo facturable de este modulo. El texto NO se guarda en
 * cache: va directo al estado del `<textarea>`, donde el odontologo lo corrige.
 *
 * DOS CODIGOS RECIBEN UN AVISO PROPIO porque el mensaje del servidor no le
 * sirve a quien dicta: el 413 llega con el texto en ingles de multer, y el 429
 * no dice que hacer. El resto —el 502 que invita a reintentar, el 503 del
 * asistente no disponible— ya trae un mensaje redactado para el usuario.
 */
export function useTranscribirDictado() {
  return useMutation({
    mutationFn: (grabacion: Blob) => transcribirDictado(grabacion),

    onSuccess: (resultado) => {
      if (resultado.texto.length === 0) {
        // No es un error: el audio no tenia voz reconocible.
        toast.info('No se reconocio voz en la grabacion', {
          description: 'Compruebe el microfono y vuelva a dictar.',
        });
        return;
      }
      toast.success('Transcripcion lista', {
        description: 'Revisela y corrijala antes de estructurarla.',
      });
    },

    onError: (error: unknown) => {
      if (error instanceof ErrorDeApi && error.status === 413) {
        toast.error('La grabacion es demasiado grande', {
          description: 'Dicte en tramos mas cortos.',
        });
        return;
      }
      if (error instanceof ErrorDeApi && error.status === 429) {
        toast.warning('Demasiadas grabaciones seguidas', {
          description:
            'Espere un minuto antes de volver a dictar, o escriba el texto.',
        });
        return;
      }
      avisarDelFallo('No se pudo transcribir el dictado', error);
    },
  });
}

/**
 * Extraccion del dictado.
 *
 * El resultado NO se guarda en cache de consultas: es un borrador que vive en el
 * estado del componente hasta que el odontologo confirma o lo descarta. Meterlo
 * en la cache daria a entender que se puede recuperar, y no se puede — el
 * backend no lo persistio en ninguna parte.
 */
export function useExtraerDocumentacion() {
  return useMutation({
    mutationFn: (cuerpo: ExtraerDocumentacion) => extraerDocumentacion(cuerpo),

    onSuccess: (propuesta) => {
      const descartadas = propuesta.piezasDescartadas.length;

      if (descartadas > 0) {
        // Se avisa en vez de callarlo: si el dictado nombraba una pieza y no
        // aparece, el odontologo tiene que saber que se perdio algo.
        toast.warning('Hay piezas que no se pudieron interpretar', {
          description: `${descartadas} numero(s) no corresponden a ninguna pieza en notacion FDI. Anotelos a mano si hacen falta.`,
        });
        return;
      }

      toast.success('Propuesta lista para revisar', {
        description: 'Todavia no se ha guardado nada.',
      });
    },

    onError: (error: unknown) => {
      avisarDelFallo('No se pudo estructurar el dictado', error);
    },
  });
}

/**
 * Confirmacion del odontologo: escribe la ficha sucesora.
 *
 * NO ES OPTIMISTA, por la misma razon que ninguna mutacion clinica lo es: lo que
 * se escribe aqui no se puede deshacer. Anticipar visualmente un acto que
 * despues no se registro dejaria al odontologo creyendo que documento algo que
 * no consta.
 *
 * Invalida historial Y odontograma, a diferencia de `useRegistrarFicha`, que
 * solo invalidaba el historial: alli se creaba una ficha sin anotaciones, y aqui
 * la ficha llega con sus piezas, asi que el mapa de la dentadura SI cambia.
 */
export function useConfirmarDocumentacion(pacienteId: string | undefined) {
  const clienteDeConsultas = useQueryClient();

  return useMutation({
    mutationFn: (cuerpo: ConfirmarDocumentacion) =>
      confirmarDocumentacion(cuerpo),

    onSuccess: (resultado) => {
      toast.success('Acto clinico registrado', {
        description: `Ficha nueva con ${resultado.piezas.length} anotacion(es). Queda asentado de forma definitiva.`,
      });
    },

    onError: (error: unknown) => {
      // Este endpoint no llama al modelo, asi que un 503 aqui es otra cosa.
      toast.error('No se pudo registrar el acto clinico', {
        description: mensajeParaUsuario(error),
      });
    },

    onSettled: () => {
      if (pacienteId === undefined) {
        return;
      }
      void clienteDeConsultas.invalidateQueries({
        queryKey: ['fichas-clinicas', pacienteId],
      });
      void clienteDeConsultas.invalidateQueries({
        queryKey: ['odontogramas', pacienteId],
      });
    },
  });
}

/**
 * Riesgo de inasistencia de un paciente.
 *
 * ES LA UNICA `useQuery` DE ESTE ARCHIVO, y la excepcion esta justificada: esta
 * funcion no usa modelo de lenguaje. Revalidarla no cuesta dinero ni escribe
 * nada, asi que cachearla es correcto — al contrario que en el triaje, donde
 * cada revalidacion seria una factura y una fila que nadie puede borrar.
 *
 * `staleTime` de 5 minutos: el score solo cambia cuando una cita cambia de
 * estado a COMPLETADA o NO_ASISTIO, algo que ocurre pocas veces al dia.
 *
 * NO SE REINTENTA ante un 403. Un PACIENTE nunca podra ver esto —el backend lo
 * excluye a proposito—, asi que reintentar seria pedir tres veces algo que ya
 * se negó por diseño.
 */
export function useRiesgoInasistencia(pacienteId: string | undefined) {
  return useQuery({
    queryKey: claves.riesgoInasistencia(pacienteId ?? 'sin-paciente'),
    queryFn: ({ signal }) => obtenerRiesgoInasistencia(pacienteId!, signal),
    enabled: pacienteId !== undefined && pacienteId.length > 0,
    staleTime: 300_000,
    retry: (intentos, error) =>
      error instanceof ErrorDeApi && error.status === 403 ? false : intentos < 2,
  });
}

/**
 * Consulta a la FAQ de tratamientos.
 *
 * Mutacion y no consulta, por el mismo motivo que el triaje: cada pregunta es
 * una llamada facturada. Cachearla invitaria a revalidarla al recuperar el foco,
 * que es exactamente lo que no debe pasar.
 */
export function useConsultarFaq() {
  return useMutation({
    mutationFn: (cuerpo: ConsultarFaq) => consultarFaq(cuerpo),

    onSuccess: (respuesta) => {
      if (!respuesta.hayRespuesta) {
        // No es un error: el catalogo de ese odontologo no cubre la pregunta, y
        // decirlo es la respuesta correcta.
        toast.info('El catalogo no cubre esa consulta', {
          description: 'Revise la respuesta o pregunte por otro odontologo.',
        });
      }
    },

    onError: (error: unknown) => {
      avisarDelFallo('No se pudo consultar el catalogo', error);
    },
  });
}
