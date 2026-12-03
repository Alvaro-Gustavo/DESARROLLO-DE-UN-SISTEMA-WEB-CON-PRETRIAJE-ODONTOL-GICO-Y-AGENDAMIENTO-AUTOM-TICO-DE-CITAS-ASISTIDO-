import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  PERFIL_PACIENTE_REPOSITORY,
  type PerfilPacientePort,
} from '../../../../shared/domain/ports/perfil-paciente.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { SalidaDelModeloInvalidaError } from '../../../ia/domain/errors/ia.errors';
import { LLM_PORT, type LlmPort } from '../../../ia/domain/ports/llm.port';
import { sanitizarPii } from '../../../ia/domain/sanitizador-pii';
import {
  HERRAMIENTA_TRIAJE,
  esquemaClasificacion,
  type ClasificacionDeTriaje,
} from '../../domain/contrato-clasificacion';
import {
  SYSTEM_PROMPT_TRIAJE,
  VERSION_PROMPT_TRIAJE,
} from '../../domain/prompt-triaje';
import {
  AtribucionDeTriajeNoPermitidaError,
  SolicitanteSinFichaDePacienteError,
} from '../../domain/errors/triaje.errors';
import {
  TRIAJE_REPOSITORY,
  type SesionTriaje,
  type TriajeRepositoryPort,
} from '../../domain/ports/triaje.repository.port';
import { esAutotriaje } from '../visibilidad';

export interface PeticionDeTriaje {
  readonly descripcion: string;
  readonly pacienteId?: string;
}

/**
 * Triaje-orquestador (Modulo 6, funcion 1).
 *
 * Clasifica una molestia descrita en lenguaje natural en urgencia y
 * especialidad orientativa, registra la sesion y devuelve su identificador para
 * que el agendamiento posterior pueda enlazarse con ella.
 *
 * NO AGENDA NADA, y es la decision de diseño mas importante de este caso de uso.
 * Devuelve una SUGERENCIA con su identificador; quien agenda es recepcion, con
 * `POST /citas` y `triajeSesionId` en el cuerpo. Encadenar aqui el agendamiento
 * automatico convertiria una orientacion en una decision clinica tomada por un
 * modelo de lenguaje sin que ninguna persona la revisara — y ademas destruiria
 * la posibilidad de evaluarlo, porque toda sugerencia acabaria "aceptada" por
 * construccion.
 *
 * Esa separacion es justamente lo que hace medible el clasificador: la tasa de
 * aceptacion sale de cruzar `triaje_sesiones` con las citas que la referencian.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * DOS LLAMADORES, Y LA ATRIBUCION NO SE DECIDE IGUAL PARA LOS DOS
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Desde el pretriaje virtual este caso de uso lo invocan dos clases de usuario, y
 * `pacienteId` —a quien pertenece la sesion— se resuelve de forma distinta en
 * cada caso:
 *
 *   RECEPCION / SUPERADMIN   lo DECLARAN, y es opcional. Transcriben la molestia
 *                            de alguien que llama, y esa persona puede no tener
 *                            ficha todavia: por eso la columna es anulable.
 *
 *   PACIENTE                 se le IMPONE desde el token. Nunca se lee del
 *                            cuerpo, ni siquiera si coincide.
 *
 * ESA ASIMETRIA ES LA MISMA DE `AgendarCitaUseCase` y `ListarCitasUseCase`, y la
 * razon es identica: el identificador por el que se atribuye un dato de salud no
 * puede venir del cliente. Si viniera, un paciente registraria un pretriaje a
 * nombre de otro — y `triaje_sesiones` es append-only, asi que esa atribucion
 * falsa no se podria corregir despues.
 *
 * NO SE IGNORA UN `pacienteId` AJENO: SE RECHAZA con 403. Ignorarlo dejaria que
 * la peticion «funcionara» con un identificador ajeno dentro, y quien la escribio
 * seguiria creyendo que el campo sirve. Ver `AtribucionDeTriajeNoPermitidaError`.
 *
 * EL `Solicitante` ES OBLIGATORIO, no opcional con un valor por omision. Un
 * parametro opcional habria evitado tocar las pruebas existentes y habria dejado
 * una via para invocar el caso de uso sin identidad — exactamente la via por la
 * que la atribucion se decide sin que nadie la autorice.
 */
@Injectable()
export class ClasificarTriajeUseCase {
  private readonly logger = new Logger(ClasificarTriajeUseCase.name);

  constructor(
    @Inject(LLM_PORT) private readonly llm: LlmPort,
    @Inject(TRIAJE_REPOSITORY) private readonly triajes: TriajeRepositoryPort,
    @Inject(PERFIL_PACIENTE_REPOSITORY)
    private readonly perfilesDePaciente: PerfilPacientePort,
  ) {}

  async ejecutar(
    peticion: PeticionDeTriaje,
    solicitante: Solicitante,
  ): Promise<SesionTriaje> {
    /*
      LA ATRIBUCION SE RESUELVE ANTES DE LLAMAR AL MODELO, y el orden importa
      porque cada llamada al modelo se factura. Si se resolviera despues, un
      paciente sin ficha gastaria una clasificacion completa para recibir despues
      un 403 — pagando por un resultado que no se guarda.
    */
    const pacienteId = await this.resolverAtribucion(peticion, solicitante);

    const respuesta = await this.llm.completarEstructurado({
      sistema: SYSTEM_PROMPT_TRIAJE,
      // Texto CRUDO: el gateway sanitiza. Hacerlo aqui tambien seria redundante
      // y, peor, daria a entender que cada caso de uso puede elegir si hacerlo.
      textoUsuario: peticion.descripcion,
      herramienta: HERRAMIENTA_TRIAJE,
    });

    const clasificacion = this.validarContraElDominio(respuesta.datos);

    return this.triajes.crear({
      descripcionOriginal: peticion.descripcion,
      pacienteId,
      clasificacion,
      modelo: respuesta.modelo,
      versionPrompt: VERSION_PROMPT_TRIAJE,
      redacciones: respuesta.redacciones,
    });
  }

  /**
   * A quien pertenece esta sesion. Del token si es autotriaje, del cuerpo si no.
   *
   * DEVUELVE `undefined` Y NO `null` cuando no hay paciente, porque es lo que
   * espera `DatosNuevaSesionTriaje.pacienteId`: el puerto declara el campo como
   * opcional, no como anulable, y el adaptador traduce la ausencia a NULL. Mezclar
   * los dos haria que una sesion anonima se guardara distinto segun por donde
   * entrara.
   */
  private async resolverAtribucion(
    peticion: PeticionDeTriaje,
    solicitante: Solicitante,
  ): Promise<string | undefined> {
    if (!esAutotriaje(solicitante.rol)) {
      // Recepcion y administracion declaran de quien es, o lo dejan anonimo.
      return peticion.pacienteId;
    }

    /*
      SE RECHAZA EL CAMPO ANTES DE RESOLVER EL PROPIO, no despues de compararlos.

      Comparar exigiria resolver primero la ficha para saber si coincide, y
      entonces una cuenta sin ficha que enviara un `pacienteId` ajeno recibiria
      «no tiene ficha» en vez de «no declare a quien pertenece»: el mensaje
      equivocado para el error que de verdad cometio. Rechazar la presencia del
      campo es ademas lo unico coherente con la regla —la atribucion sale del
      token y de ningun otro sitio—, que no depende de con que se compare.
    */
    if (peticion.pacienteId !== undefined) {
      throw new AtribucionDeTriajeNoPermitidaError();
    }

    const propio = await this.perfilesDePaciente.resolverPacienteIdPorUsuario(
      solicitante.usuarioId,
    );

    if (propio === null) {
      throw new SolicitanteSinFichaDePacienteError();
    }

    return propio;
  }

  /**
   * Valida la salida del modelo con el MISMO rigor que una entrada humana.
   *
   * Es el principio que sostiene toda la capa de IA: lo que devuelve el modelo
   * no es mas de fiar que lo que escribe un desconocido en un formulario. Si
   * propone una especialidad fuera del vocabulario, se rechaza — igual que
   * `NumeroPieza.crear()` rechaza la pieza 29 venga de quien venga.
   *
   * SE VUELVE A SANITIZAR EL TEXTO LIBRE, en el camino de vuelta. El
   * `razonamientoOrientativo` es el unico campo que el modelo redacta, y va a
   * una tabla que no admite borrado: si arrastrase un correo o un telefono que
   * el modelo copio de la entrada, ese dato quedaria ahi para siempre. Sanitizar
   * a la salida cuesta nada y cierra el unico hueco que quedaba.
   */
  private validarContraElDominio(datos: unknown): ClasificacionDeTriaje {
    const resultado = esquemaClasificacion.safeParse(datos);

    if (!resultado.success) {
      // El detalle va al log, no al cliente: incluye lo que el modelo devolvio,
      // y eso puede arrastrar fragmentos del texto original (ASVS V7.4.1).
      this.logger.warn(
        `Salida de triaje rechazada por el dominio: ${resultado.error.issues
          .map((i) => `${i.path.join('.')} ${i.code}`)
          .join('; ')}`,
      );

      throw new SalidaDelModeloInvalidaError(
        'la clasificacion no encaja con las categorias permitidas',
      );
    }

    const saneado = sanitizarPii(resultado.data.razonamientoOrientativo);

    if (saneado.huboRedacciones) {
      // No se rechaza la clasificacion entera por esto: urgencia y especialidad
      // siguen siendo validas y utiles. Se limpia el texto y se deja constancia.
      this.logger.warn(
        'El razonamiento del modelo contenia datos identificables; se redactaron antes de persistir',
      );
    }

    return { ...resultado.data, razonamientoOrientativo: saneado.texto };
  }
}
