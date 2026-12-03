import { Inject, Injectable, Logger } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { SalidaDelModeloInvalidaError } from '../../../ia/domain/errors/ia.errors';
import {
  TRANSCRIPTOR_PORT,
  type TranscriptorPort,
} from '../../../ia/domain/ports/transcriptor.port';
import {
  HERRAMIENTA_TRANSCRIPCION,
  MAX_TOKENS_TRANSCRIPCION,
  esquemaTranscripcion,
} from '../../domain/contrato-transcripcion';
import { FirmaClinicaNoPermitidaError } from '../../domain/errors/fichas-clinicas.errors';
import { SYSTEM_PROMPT_TRANSCRIPCION } from '../../domain/prompt-transcripcion';
import { AudioDeDictado } from '../../domain/value-objects/audio-de-dictado.vo';
import { puedeFirmarActoClinico } from '../visibilidad';

/**
 * Dictado por voz — mitad de TRANSCRIPCION.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * POR QUE TRANSCRIBIR Y ESTRUCTURAR SON DOS PASOS, Y NO UNO
 * ────────────────────────────────────────────────────────────────────────────
 *
 * El modelo podria recibir el audio y devolver directamente los hallazgos por
 * pieza: una llamada en vez de dos, y mas barata. Se descarto porque eliminaria
 * la UNICA oportunidad del doctor de ver que entendio la maquina antes de que lo
 * interprete. Un «la 26» oido como «la 36» se convertiria en un hallazgo en la
 * pieza equivocada, y en la propuesta estructurada ese error ya no se ve como un
 * error de audicion: se ve como un dato clinico plausible.
 *
 * Con la transcripcion en medio, el texto vuelve al `<textarea>` del doctor, que
 * lo lee y corrige, y solo entonces lo envia a `/extraer`. Es la misma pausa que
 * separa `/extraer` de `/confirmar`, puesta un paso antes: hay DOS revisiones
 * humanas entre la voz y el historial clinico.
 *
 * NO PERSISTE NADA Y NO TIENE CON QUE. Como el extractor, no recibe el
 * repositorio. El audio llega en memoria, se envia y se descarta al terminar la
 * peticion; la transcripcion vuelve al cliente y tampoco se guarda.
 *
 * NI EL AUDIO NI LA TRANSCRIPCION VAN AL LOG, en ningun camino: los dos son
 * dato de salud (ASVS V7.4.1). Solo se registran codigos de validacion.
 */
@Injectable()
export class TranscribirDictadoUseCase {
  private readonly logger = new Logger(TranscribirDictadoUseCase.name);

  constructor(
    @Inject(TRANSCRIPTOR_PORT) private readonly transcriptor: TranscriptorPort,
  ) {}

  async ejecutar(
    bytes: Uint8Array,
    solicitante: Solicitante,
  ): Promise<{ readonly texto: string }> {
    /*
      Solo un odontologo, por los mismos dos motivos que el extractor: lo que se
      transcribe es el borrador de un acto que solo el firma, y cada llamada se
      factura. El `@Roles` del controlador ya lo exige; se repite aqui porque el
      caso de uso no puede depender de quien lo invoca.

      Va ANTES de mirar el audio: a quien no puede transcribir no se le dice si
      su archivo era valido.
    */
    if (!puedeFirmarActoClinico(solicitante)) {
      throw new FirmaClinicaNoPermitidaError();
    }

    const audio = AudioDeDictado.crear(bytes);

    const respuesta = await this.transcriptor.transcribirAudio({
      sistema: SYSTEM_PROMPT_TRANSCRIPCION,
      audio: audio.bytes,
      // El tipo DERIVADO DE LA FIRMA, no el que declaro el cliente.
      mime: audio.mime,
      herramienta: HERRAMIENTA_TRANSCRIPCION,
      maxTokens: MAX_TOKENS_TRANSCRIPCION,
    });

    const resultado = esquemaTranscripcion.safeParse(respuesta.datos);

    if (!resultado.success) {
      this.logger.warn(
        `Salida de transcripcion rechazada por el dominio: ${resultado.error.issues
          .map((issue) => `${issue.path.join('.')} ${issue.code}`)
          .join('; ')}`,
      );

      throw new SalidaDelModeloInvalidaError(
        'la transcripcion no tiene la estructura esperada',
      );
    }

    return { texto: resultado.data.transcripcion };
  }
}
