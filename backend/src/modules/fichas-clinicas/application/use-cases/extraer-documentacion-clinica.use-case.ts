import { Inject, Injectable, Logger } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { SalidaDelModeloInvalidaError } from '../../../ia/domain/errors/ia.errors';
import { LLM_PORT, type LlmPort } from '../../../ia/domain/ports/llm.port';
import { sanitizarPii, type CategoriaPii } from '../../../ia/domain/sanitizador-pii';
import {
  HERRAMIENTA_DOCUMENTACION,
  esquemaDocumentacion,
  type DocumentacionExtraida,
} from '../../domain/contrato-documentacion';
import { FirmaClinicaNoPermitidaError } from '../../domain/errors/fichas-clinicas.errors';
import {
  SYSTEM_PROMPT_DOCUMENTACION,
  VERSION_PROMPT_DOCUMENTACION,
} from '../../domain/prompt-documentacion';
import { EstadoPieza } from '../../domain/value-objects/estado-pieza.vo';
import { NumeroPieza } from '../../domain/value-objects/numero-pieza.vo';
import { puedeFirmarActoClinico } from '../visibilidad';

export interface PeticionDeExtraccion {
  readonly dictado: string;
}

/** Un hallazgo que ya paso por los Value Objects del dominio. */
export interface HallazgoPropuesto {
  readonly numeroPieza: NumeroPieza;
  readonly estado: EstadoPieza;
  readonly observacion: string | null;
}

/**
 * Lo que el modelo propone, despues de que el dominio lo haya filtrado.
 *
 * NO ES UNA ENTIDAD Y NO TIENE IDENTIDAD: no se guarda en ninguna parte. Es un
 * borrador que viaja al cliente, el doctor lo edita y lo devuelve por el
 * endpoint de confirmacion. Ver la nota de cabecera del caso de uso.
 */
export interface PropuestaDocumentacion {
  readonly hallazgos: readonly HallazgoPropuesto[];
  readonly notas: string;
  /**
   * Numeros de pieza que el modelo propuso y el dominio rechazo.
   *
   * Se informan en vez de callarse: si el modelo entendio "la 29" y esa pieza no
   * existe, el doctor tiene que saber que algo de su dictado no llego, para
   * anadirlo a mano. Son enteros generados por el modelo, no datos del paciente.
   */
  readonly piezasDescartadas: readonly number[];
  readonly modelo: string;
  readonly versionPrompt: string;
  readonly redacciones: Readonly<Record<CategoriaPii, number>>;
  readonly huboRedacciones: boolean;
}

/**
 * Documentacion clinica asistida (Modulo 6, funcion 2) — mitad de EXTRACCION.
 *
 * NO PERSISTE NADA, Y ESA ES LA REGLA DE ORO DEL DOMINIO ENTERO. No es una
 * precaucion de producto ni una preferencia de diseno: es la unica forma
 * compatible con un ledger append-only. Si este caso de uso escribiera la ficha
 * directamente, una extraccion erronea quedaria en el historial clinico PARA
 * SIEMPRE — `trg_bloquear_mutacion_fichas` impide corregirla, y lo unico posible
 * seria anadir otra ficha que la contradijera, dejando las dos. En una tabla que
 * si admitiera UPDATE, auto-guardar seria un error recuperable; aqui no lo es.
 *
 * Por eso el caso de uso esta partido en dos y no en uno. La otra mitad es
 * ConfirmarDocumentacionClinicaUseCase, que solo recibe lo que el doctor
 * devolvio.
 *
 * NO EXISTE INYECCION DEL REPOSITORIO en esta clase, y es deliberado: la
 * garantia de que no se guarda nada no depende de que nadie llame al metodo
 * equivocado, depende de que este caso de uso no tenga con que escribir. Es el
 * mismo criterio con el que el puerto de fichas no declara `actualizar`.
 */
@Injectable()
export class ExtraerDocumentacionClinicaUseCase {
  private readonly logger = new Logger(ExtraerDocumentacionClinicaUseCase.name);

  constructor(@Inject(LLM_PORT) private readonly llm: LlmPort) {}

  async ejecutar(
    peticion: PeticionDeExtraccion,
    solicitante: Solicitante,
  ): Promise<PropuestaDocumentacion> {
    /*
      Solo un odontologo, igual que para firmar — aunque aqui no se escriba nada.
      Dos motivos independientes:

        1. Lo que se extrae es el borrador de un acto que solo el puede firmar.
           Dejar que otro rol lo generara produciria borradores clinicos en manos
           de quien no puede convertirlos en nada.
        2. Cada llamada cuesta dinero real. La superficie que puede gastarlo debe
           ser la minima.

      SUPERADMIN queda fuera por lo mismo que en RegistrarFichaClinicaUseCase:
      audita, no firma.
    */
    if (!puedeFirmarActoClinico(solicitante)) {
      throw new FirmaClinicaNoPermitidaError();
    }

    const respuesta = await this.llm.completarEstructurado({
      sistema: SYSTEM_PROMPT_DOCUMENTACION,
      // Texto CRUDO: el gateway sanitiza. Hacerlo tambien aqui daria a entender
      // que cada caso de uso puede elegir si hacerlo.
      textoUsuario: peticion.dictado,
      herramienta: HERRAMIENTA_DOCUMENTACION,
    });

    const documentacion = this.validarForma(respuesta.datos);
    const { hallazgos, piezasDescartadas } = this.filtrarPorElDominio(
      documentacion,
    );

    return {
      hallazgos,
      notas: this.limpiar(documentacion.notas, 'las notas'),
      piezasDescartadas,
      modelo: respuesta.modelo,
      versionPrompt: VERSION_PROMPT_DOCUMENTACION,
      redacciones: respuesta.redacciones,
      huboRedacciones: respuesta.huboRedacciones,
    };
  }

  /**
   * Primera puerta: la FORMA de la respuesta.
   *
   * Si el modelo no devolvio algo con la estructura pactada, no hay nada que
   * filtrar y se rechaza entero. Distinto de un hallazgo invalido dentro de una
   * respuesta bien formada, que se descarta individualmente.
   */
  private validarForma(datos: unknown): DocumentacionExtraida {
    const resultado = esquemaDocumentacion.safeParse(datos);

    if (!resultado.success) {
      // Solo los codigos de error al log, nunca el valor recibido: puede
      // arrastrar fragmentos del dictado, que es dato de salud (ASVS V7.4.1).
      this.logger.warn(
        `Salida de documentacion rechazada por el dominio: ${resultado.error.issues
          .map((issue) => `${issue.path.join('.')} ${issue.code}`)
          .join('; ')}`,
      );

      throw new SalidaDelModeloInvalidaError(
        'la documentacion extraida no tiene la estructura esperada',
      );
    }

    return resultado.data;
  }

  /**
   * Segunda puerta: los VALUE OBJECTS del dominio.
   *
   * Aqui esta la diferencia con el triaje, y es la decision de diseno que mas
   * merece explicacion. En triaje una clasificacion invalida invalida la sesion
   * entera, porque es UN resultado indivisible. Aqui la respuesta son N hallazgos
   * independientes: si el modelo acierta cuatro piezas y alucina una quinta,
   * rechazarlo todo obligaria al doctor a repetir el dictado completo por un
   * error del que no es responsable, y ademas volveria a costar dinero.
   *
   * Asi que el hallazgo invalido se DESCARTA y se INFORMA. Lo que no se hace
   * nunca es corregirlo: no se redondea la pieza 29 a la 28 ni se elige el estado
   * mas parecido. Adivinar sobre un registro clinico es peor que perderlo, porque
   * el doctor no tendria como notarlo.
   *
   * `NumeroPieza.crear()` es la MISMA funcion que valida una peticion humana. La
   * salida de un modelo no merece menos escrutinio que un formulario: merece
   * exactamente el mismo.
   */
  private filtrarPorElDominio(documentacion: DocumentacionExtraida): {
    hallazgos: readonly HallazgoPropuesto[];
    piezasDescartadas: readonly number[];
  } {
    const hallazgos: HallazgoPropuesto[] = [];
    const piezasDescartadas: number[] = [];

    for (const hallazgo of documentacion.hallazgos) {
      let numeroPieza: NumeroPieza;

      try {
        numeroPieza = NumeroPieza.crear(hallazgo.numeroPieza);
      } catch {
        piezasDescartadas.push(hallazgo.numeroPieza);
        continue;
      }

      const observacion = this.limpiar(
        hallazgo.observacion,
        `la observacion de la pieza ${numeroPieza.valor}`,
      );

      hallazgos.push({
        numeroPieza,
        estado: hallazgo.estado,
        // Cadena vacia significa "sin observacion": ver la nota del contrato
        // sobre por que el esquema no usa null.
        observacion: observacion.length === 0 ? null : observacion,
      });
    }

    if (piezasDescartadas.length > 0) {
      this.logger.warn(
        `El modelo propuso ${piezasDescartadas.length} pieza(s) fuera de la notacion FDI; se descartaron`,
      );
    }

    return { hallazgos, piezasDescartadas };
  }

  /**
   * Re-sanitiza el texto libre en el camino de VUELTA.
   *
   * El prompt le pide al modelo que no incluya datos identificables, y eso es una
   * instruccion, no una garantia. Estos campos son los unicos que el modelo
   * redacta y van a una tabla que no admite borrado: un correo o un telefono que
   * el modelo copiara del dictado quedaria ahi para siempre. Sanitizar a la
   * salida cuesta nada y cierra el hueco.
   *
   * No se rechaza la propuesta por esto: el resto de la extraccion sigue siendo
   * valida y util. Se limpia y se deja constancia.
   */
  private limpiar(texto: string, donde: string): string {
    const saneado = sanitizarPii(texto);

    if (saneado.huboRedacciones) {
      this.logger.warn(
        `El modelo incluyo datos identificables en ${donde}; se redactaron antes de proponerlos`,
      );
    }

    return saneado.texto;
  }
}
