import { Injectable } from '@nestjs/common';

import { AsistenteNoDisponibleError } from '../domain/errors/ia.errors';
import type { LlmPort, RespuestaEstructurada } from '../domain/ports/llm.port';
import type {
  RespuestaTranscripcion,
  TranscriptorPort,
} from '../domain/ports/transcriptor.port';

/**
 * Adaptador que se instala cuando no hay proveedor configurado.
 *
 * POR QUE UN ADAPTADOR QUE SOLO FALLA, EN VEZ DE NO REGISTRAR NADA
 *
 * Si `LLM_PORT` no existiera sin clave, Nest fallaria al resolver las
 * dependencias y **la aplicacion entera no arrancaria**: agenda, fichas, caja y
 * auditoria caidas porque falta una clave de una funcion opcional. Eso es
 * desproporcionado.
 *
 * Con este adaptador el sistema arranca completo y solo los endpoints de IA
 * responden 503 con un mensaje que dice que se puede continuar sin ellos. La
 * degradacion queda acotada a la funcion que realmente depende del proveedor.
 *
 * TAMPOCO SIMULA RESPUESTAS. Seria facil devolver una clasificacion inventada
 * por reglas y que todo "funcionara"; seria tambien la peor opcion posible.
 * Un triaje falso que parece real es peor que un triaje ausente, y en las
 * pruebas daria verde sin haber ejercido nada. Las suites que necesitan una
 * respuesta sustituyen el puerto por un doble explicito, que se ve en el codigo
 * del test.
 */
@Injectable()
export class LlmNoConfiguradoAdapter implements LlmPort, TranscriptorPort {
  readonly identificadorModelo = 'no-configurado';

  completarEstructurado(): Promise<RespuestaEstructurada> {
    return Promise.reject(new AsistenteNoDisponibleError());
  }

  /** Sin proveedor no hay transcripcion: el odontologo sigue pudiendo teclear. */
  transcribirAudio(): Promise<RespuestaTranscripcion> {
    return Promise.reject(new AsistenteNoDisponibleError());
  }
}
