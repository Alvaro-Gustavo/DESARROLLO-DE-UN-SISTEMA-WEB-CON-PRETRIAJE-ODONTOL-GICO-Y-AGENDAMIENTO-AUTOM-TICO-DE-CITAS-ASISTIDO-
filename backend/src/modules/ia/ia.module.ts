import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { LLM_PORT, type LlmPort } from './domain/ports/llm.port';
import {
  TRANSCRIPTOR_PORT,
  type TranscriptorPort,
} from './domain/ports/transcriptor.port';
import { GeminiLlmAdapter } from './infrastructure/gemini-llm.adapter';
import { LlmNoConfiguradoAdapter } from './infrastructure/llm-no-configurado.adapter';

/**
 * Modelo por defecto: rapido y barato, que es lo que pide una clasificacion de
 * tres niveles. Se sobreescribe con `GEMINI_MODELO` sin tocar codigo.
 *
 * POR QUE ESTE Y NO OTRO — ELEGIDO MIDIENDO, NO POR NUMERO DE VERSION
 *
 * El valor anterior era `gemini-2.5-flash`, y **fallaba siempre**: el proveedor
 * responde 404 «no longer available to new users». El sintoma era el peor
 * posible, porque con una clave valida y bien configurada todo el Modulo 6
 * respondia 503 — indistinguible de no tener clave, que es justo el caso que el
 * sistema esta disenado para tolerar. Detalle que conviene recordar: ese modelo
 * SI aparece en el listado de la API; la restriccion es por antiguedad de la
 * cuenta. Listar modelos no lo habria detectado, solo intentar generar.
 *
 * La sustitucion se decidio midiendo contra la API real, no por elegir el numero
 * de version mas alto. Cuatro llamadas por modelo con el prompt de triaje, mas
 * cuatro sintomas de distinta especialidad:
 *
 *   gemini-3.8-flash        2/4   503 UNAVAILABLE en la mitad de los intentos
 *   gemini-3.7-flash        0/4   503 UNAVAILABLE siempre
 *   gemini-3.5-flash-lite   0/4   400 INVALID_ARGUMENT (rechaza esta peticion)
 *   gemini-3.5-flash        4/4   pero 9-14 s por llamada
 *   gemini-3.1-flash-lite   4/4   1,1-4,3 s  <-- elegido
 *
 * Los dos que respondieron siempre clasificaron IGUAL los cuatro sintomas, asi
 * que la diferencia no era de calidad sino de latencia y disponibilidad. Entre
 * dos modelos que aciertan lo mismo se toma el mas rapido y barato: este
 * endpoint es sincrono —una recepcionista espera con el paciente al telefono— y
 * es el unico punto del sistema cuyo coste marginal es dinero real.
 *
 * ADVERTENCIA PARA QUIEN LO REVISE MANANA: las cifras de arriba son una foto del
 * 2026-09-20. Los 503 son por demanda y se mueven; el 404 de 2.5-flash no. Si
 * este modelo empieza a fallar, la variable `GEMINI_MODELO` permite cambiarlo
 * sin recompilar, que es exactamente para lo que existe.
 */
const MODELO_POR_DEFECTO = 'gemini-3.1-flash-lite';

/**
 * Infraestructura de IA compartida: un unico gateway al modelo y un unico
 * sanitizador de PII, como describe el enfoque del Modulo 6.
 *
 * `@Global` por el mismo motivo que AuditoriaModule: es una capacidad
 * transversal que consumen modulos de dominios distintos —Citas para el triaje,
 * Fichas para la documentacion asistida, Catalogo para la FAQ— y declararla en
 * los `imports` de cada uno solo repetiria la misma linea.
 *
 * QUE ADAPTADOR SE INSTALA, Y CUANDO
 *
 * Se decide UNA vez al arrancar, segun exista `GEMINI_API_KEY`. Sin clave se
 * instala el adaptador que falla con 503, de modo que el resto del sistema
 * arranca intacto y solo la IA queda indisponible.
 *
 * La variable es OPCIONAL en `env.validation.ts` a proposito: exigirla
 * impediria levantar el backend a quien solo quiera trabajar en agenda o caja,
 * y convertiria una funcion opcional en un requisito de arranque.
 *
 * CAMBIO DE PROVEEDOR: ANTHROPIC -> GOOGLE AI STUDIO (GEMINI)
 *
 * Lo unico que cambio fue este `useFactory` y el archivo del adaptador. Ni el
 * puerto, ni el contrato Zod, ni los casos de uso, ni las pruebas del caso de
 * uso se tocaron — porque ninguno sabia quien era el proveedor. La sustitucion
 * es la comprobacion empirica de que la arquitectura hexagonal de este modulo no
 * era decorativa: el proveedor resulto ser un detalle reemplazable, que es
 * justamente lo que un puerto promete y casi nunca se verifica.
 */
@Global()
@Module({
  providers: [
    {
      provide: LLM_PORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService): LlmPort & TranscriptorPort => {
        const logger = new Logger('IaModule');
        const apiKey = config.get<string>('GEMINI_API_KEY');

        if (apiKey === undefined || apiKey.trim().length === 0) {
          // Se avisa una sola vez al arrancar, no en cada peticion. Nunca se
          // registra la clave ni su longitud.
          logger.warn(
            'Sin proveedor de modelo configurado: las funciones de asistencia responderan 503',
          );
          return new LlmNoConfiguradoAdapter();
        }

        const modelo =
          config.get<string>('GEMINI_MODELO') ?? MODELO_POR_DEFECTO;

        // Se registra el MODELO, nunca la clave ni su longitud: saber que
        // version esta activa es lo que hace falta para interpretar los
        // resultados guardados en `triaje_sesiones.modelo`.
        logger.log(`Gateway al modelo de lenguaje activo (${modelo})`);
        return new GeminiLlmAdapter(apiKey, modelo);
      },
    },
    /*
      La transcripcion de voz es un puerto aparte —ver la cabecera de
      `TranscriptorPort`: no puede prometer la sanitizacion que `LlmPort` si
      promete— pero la MISMA instancia lo implementa. `useExisting` reutiliza
      la decision de arriba en vez de repetirla: con clave, Gemini; sin ella, el
      adaptador que responde 503. No puede darse que uno funcione y el otro no
      por una configuracion distinta.
    */
    { provide: TRANSCRIPTOR_PORT, useExisting: LLM_PORT },
  ],
  exports: [LLM_PORT, TRANSCRIPTOR_PORT],
})
export class IaModule {}
