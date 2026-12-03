import { api } from '@/lib/http/cliente';
import type {
  ClasificarTriaje,
  ConfirmarDocumentacion,
  ConsultarFaq,
  DocumentacionConfirmadaRespuesta,
  ExtraerDocumentacion,
  FaqRespuesta,
  PropuestaDocumentacionRespuesta,
  RiesgoInasistenciaRespuesta,
  TranscripcionRespuesta,
  TriajeRespuesta,
} from '@/types/api';
import { extensionDeAudio } from '@/lib/voz/grabacion';

/**
 * Llamadas al Modulo 6 (inteligencia operativa).
 *
 * TODAS PUEDEN DEVOLVER 503, Y ESO NO ES UN FALLO DEL SISTEMA. Si no hay
 * proveedor configurado —o si no responde— el backend contesta con un 503 cuyo
 * mensaje dice que se puede continuar sin el asistente. Es la respuesta
 * correcta, no una averia: el triaje orienta el agendamiento y la documentacion
 * asistida ahorra tecleo. Ninguna de las dos es requisito para trabajar.
 *
 * Las pantallas que consumen esto tienen que decirlo con esas palabras, porque
 * un "error del servidor" generico haria que recepcion dejara de agendar
 * creyendo que el sistema esta caido.
 */

/**
 * Clasifica una molestia descrita en lenguaje natural.
 *
 * NO AGENDA NADA. Devuelve una sugerencia con su identificador, y quien agenda
 * es una persona usando `POST /citas` con `triajeSesionId` en el cuerpo. Esa
 * separacion es lo que impide que una salida de modelo se convierta en una
 * decision clinica sin que nadie la revise, y ademas es lo que hace medible al
 * clasificador: la tasa de aceptacion sale de cruzar las sesiones con las citas
 * que las referencian.
 *
 * Devuelve **201**: la sesion se persiste en `triaje_sesiones`, que es
 * append-only.
 */
export const clasificarTriaje = (
  cuerpo: ClasificarTriaje,
): Promise<TriajeRespuesta> => api.post<TriajeRespuesta>('/triaje', cuerpo);

/**
 * Pretriaje virtual: el PACIENTE clasifica su propia molestia (RF-10).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * FUNCION PROPIA AUNQUE LLAME AL MISMO ENDPOINT QUE `clasificarTriaje`
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Es exactamente la decision que tomo `reservas.ts` al separar `reservarCita` de
 * `agendarCita`, y por la misma razon: no es de organizacion, es de CONTRATO.
 *
 *   `clasificarTriaje`  se usa DECLARANDO de quien es la molestia. Recepcion
 *                       transcribe lo que alguien describe por telefono, y esa
 *                       persona puede no tener ficha todavia.
 *   `autotriajarse`     se usa SIN declararlo, porque el backend impone la ficha
 *                       del token.
 *
 * Si compartieran funcion, la siguiente persona que necesitara el pretriaje desde
 * el portal encontraria primero `clasificarTriaje(cuerpo)` —que acepta
 * `pacienteId`— y lo enviaria. Y el backend **no lo ignora: responde 403**. Seria
 * una llamada que parece correcta y falla siempre.
 *
 * EL CUERPO NO TIENE `pacienteId`, Y ESO ES TODO EL PUNTO DE ESTA FUNCION: el
 * tipo no permite enviarlo, asi que el error no es posible desde aqui.
 */
export const autotriajarse = (descripcion: string): Promise<TriajeRespuesta> =>
  api.post<TriajeRespuesta>('/triaje', { descripcion });

/** Recupera una sesion ya clasificada sin gastar otra llamada al modelo. */
export const obtenerSesionTriaje = (
  id: string,
  signal?: AbortSignal,
): Promise<TriajeRespuesta> =>
  api.get<TriajeRespuesta>(`/triaje/${id}`, signal);

/**
 * Convierte una grabacion del dictado en texto. NO GUARDA NADA.
 *
 * ES EL PASO ANTERIOR A `extraerDocumentacion`, Y NO SE ENCADENA CON EL. El
 * texto vuelve al `<textarea>` para que el odontologo lea que entendio la
 * maquina —un «26» oido como «36» se ve aqui como lo que es, un error de
 * audicion— y solo despues, con su correccion, se estructura. Llamar a las dos
 * seguidas desde el codigo eliminaria esa revision.
 *
 * Viaja como `multipart/form-data` por `api.subir`, que deja al navegador
 * componer el `boundary`. El campo se llama `audio`: es parte del contrato.
 *
 * Errores con significado propio: **502** si el modelo devolvio algo
 * inutilizable (reintentar suele bastar), **503** si no hay proveedor, **413**
 * si la grabacion supera 10 MiB, **429** tras cinco grabaciones en un minuto.
 */
export const transcribirDictado = (
  grabacion: Blob,
): Promise<TranscripcionRespuesta> => {
  const formulario = new FormData();
  formulario.append(
    'audio',
    grabacion,
    `dictado.${extensionDeAudio(grabacion.type)}`,
  );

  return api.subir<TranscripcionRespuesta>(
    '/documentacion-clinica/transcribir',
    formulario,
  );
};

/**
 * Estructura un dictado libre en candidatos. NO GUARDA NADA.
 *
 * Devuelve 200 y no 201 precisamente porque no crea ningun recurso. La propuesta
 * no tiene identificador y no se puede volver a pedir: vive en memoria del
 * navegador hasta que el odontologo confirma o la descarta.
 */
export const extraerDocumentacion = (
  cuerpo: ExtraerDocumentacion,
): Promise<PropuestaDocumentacionRespuesta> =>
  api.post<PropuestaDocumentacionRespuesta>(
    '/documentacion-clinica/extraer',
    cuerpo,
  );

/**
 * Persiste lo confirmado como una ficha NUEVA con sus anotaciones, de forma
 * atomica.
 *
 * DEFINITIVO AL ENVIAR, igual que `registrarFicha`. No actualiza ninguna ficha
 * existente ni siquiera cuando corrige una: `fichas_clinicas` es un ledger
 * append-only y una correccion es una entrada nueva.
 *
 * Este endpoint NO llama al modelo, asi que un 503 del proveedor no impide
 * confirmar. Tampoco exige haber extraido antes: enviar hallazgos escritos a
 * mano es una via legitima.
 */
export const confirmarDocumentacion = (
  cuerpo: ConfirmarDocumentacion,
): Promise<DocumentacionConfirmadaRespuesta> =>
  api.post<DocumentacionConfirmadaRespuesta>(
    '/documentacion-clinica/confirmar',
    cuerpo,
  );

/**
 * Riesgo de que el paciente no acuda a su cita.
 *
 * ES LA EXCEPCION DE ESTE ARCHIVO: **no usa modelo de lenguaje**. Es calculo
 * estadistico sobre el historial de citas con suavizado de Laplace, asi que no
 * cuesta dinero por llamada y no puede devolver 503 por falta de proveedor. Vive
 * aqui porque es la funcion 3 del Modulo 6, no porque comparta infraestructura.
 *
 * Devuelve `nivel: 'DESCONOCIDO'` cuando el paciente no tiene desenlaces
 * registrados. Eso NO es riesgo bajo: es ausencia de datos, y la interfaz tiene
 * que distinguirlo.
 *
 * Un PACIENTE recibe 403. El resto del personal, 200 — incluso si el paciente no
 * existe, en cuyo caso responde DESCONOCIDO en vez de 404: el endpoint no es una
 * via para averiguar si un identificador corresponde a alguien real.
 */
export const obtenerRiesgoInasistencia = (
  pacienteId: string,
  signal?: AbortSignal,
): Promise<RiesgoInasistenciaRespuesta> =>
  api.get<RiesgoInasistenciaRespuesta>(
    `/citas/riesgo-inasistencia/${pacienteId}`,
    signal,
  );

/**
 * Pregunta sobre el catalogo de UN odontologo.
 *
 * EL MODELO NO ESCRIBE LOS PRECIOS. Selecciona que tratamientos responden la
 * pregunta; los importes los pone el backend desde la base, y llegan en
 * `tratamientos` con el mismo formato que `GET /tipos-tratamiento`. El texto de
 * `respuesta` viene garantizado sin ninguna cifra.
 *
 * `doctorId` es obligatorio salvo para un ODONTOLOGO, que consulta el suyo. No
 * existe un catalogo "de la clinica": cada odontologo tiene sus propios precios,
 * y responder con una mezcla daria un importe que nadie cobra.
 */
export const consultarFaq = (cuerpo: ConsultarFaq): Promise<FaqRespuesta> =>
  api.post<FaqRespuesta>('/faq-tratamientos', cuerpo);
