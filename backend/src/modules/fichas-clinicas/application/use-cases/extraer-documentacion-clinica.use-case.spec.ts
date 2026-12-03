import { Logger } from '@nestjs/common';

import { SalidaDelModeloInvalidaError } from '../../../ia/domain/errors/ia.errors';
import type { LlmPort, PeticionEstructurada } from '../../../ia/domain/ports/llm.port';
import { CategoriaPii } from '../../../ia/domain/sanitizador-pii';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { FirmaClinicaNoPermitidaError } from '../../domain/errors/fichas-clinicas.errors';
import { EstadoPieza } from '../../domain/value-objects/estado-pieza.vo';
import { ExtraerDocumentacionClinicaUseCase } from './extraer-documentacion-clinica.use-case';

/**
 * Lo que se prueba aqui es, sobre todo, UNA COSA QUE NO DEBE PASAR: que este caso
 * de uso escriba algo. El resto son las dos puertas de validacion —forma y value
 * objects— y la frontera de autorizacion.
 *
 * No se prueba contra un modelo real: una prueba unitaria no debe depender de la
 * red, de una clave, ni costar dinero.
 */
describe('ExtraerDocumentacionClinicaUseCase', () => {
  const SIN_REDACCIONES: Record<CategoriaPii, number> = {
    EMAIL: 0,
    TELEFONO: 0,
    DOCUMENTO: 0,
    URL: 0,
    FECHA: 0,
  };

  const ODONTOLOGO: Solicitante = {
    usuarioId: '11111111-1111-4111-8111-111111111111',
    rol: RolUsuario.ODONTOLOGO,
  };

  let enviado: PeticionEstructurada | undefined;

  /** Doble del puerto que devuelve lo que se le indique. */
  function llmQueDevuelve(datos: Record<string, unknown>): LlmPort {
    return {
      identificadorModelo: 'gemini-2.5-flash',
      completarEstructurado: (peticion) => {
        enviado = peticion;
        return Promise.resolve({
          datos,
          modelo: 'gemini-2.5-flash',
          redacciones: SIN_REDACCIONES,
          huboRedacciones: false,
        });
      },
    };
  }

  const SALIDA_VALIDA = {
    hallazgos: [
      { numeroPieza: 26, estado: 'CARIES', observacion: 'cara distal' },
      { numeroPieza: 11, estado: 'OBTURADA', observacion: '' },
    ],
    notas: 'Control de rutina. Se indica higiene interdental.',
  };

  beforeEach(() => {
    enviado = undefined;
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('estructura el dictado en hallazgos validados por el dominio', async () => {
    const caso = new ExtraerDocumentacionClinicaUseCase(
      llmQueDevuelve(SALIDA_VALIDA),
    );

    const propuesta = await caso.ejecutar(
      { dictado: 'la 26 con caries en distal, la 11 ya obturada' },
      ODONTOLOGO,
    );

    expect(propuesta.hallazgos).toHaveLength(2);
    // Value object, no un entero suelto: quien lo consuma tiene cuadrante().
    expect(propuesta.hallazgos[0].numeroPieza.valor).toBe(26);
    expect(propuesta.hallazgos[0].estado).toBe(EstadoPieza.CARIES);
    expect(propuesta.hallazgos[0].observacion).toBe('cara distal');
    expect(propuesta.piezasDescartadas).toEqual([]);
  });

  it('normaliza la observacion vacia a null, que es lo que guarda la columna', async () => {
    const caso = new ExtraerDocumentacionClinicaUseCase(
      llmQueDevuelve(SALIDA_VALIDA),
    );

    const propuesta = await caso.ejecutar(
      { dictado: 'la 26 con caries en distal, la 11 ya obturada' },
      ODONTOLOGO,
    );

    // El contrato con el modelo usa "" porque null complica el JSON Schema; la
    // traduccion a null vive aqui.
    expect(propuesta.hallazgos[1].observacion).toBeNull();
  });

  it('envia el prompt de documentacion y el texto CRUDO: sanitiza el gateway', async () => {
    const caso = new ExtraerDocumentacionClinicaUseCase(
      llmQueDevuelve(SALIDA_VALIDA),
    );
    const dictado = 'paciente Juan, tel 71234567, la 26 con caries';

    await caso.ejecutar({ dictado }, ODONTOLOGO);

    // Crudo a proposito: sanitizar tambien aqui daria a entender que cada caso
    // de uso puede elegir si hacerlo. La garantia esta en el adaptador.
    expect(enviado?.textoUsuario).toBe(dictado);
    expect(enviado?.sistema).toContain('NO DIAGNOSTICAS');
    expect(enviado?.herramienta.nombre).toBe(
      'estructurar_documentacion_clinica',
    );
  });

  describe('la regla de oro: no persiste nada', () => {
    it('no recibe el repositorio, asi que no puede escribir', () => {
      const caso = new ExtraerDocumentacionClinicaUseCase(
        llmQueDevuelve(SALIDA_VALIDA),
      );

      /*
        No se comprueba "no se llamo a crear": se comprueba que NO HAY con que
        llamar. Es una garantia estructural, no una de comportamiento — un
        refactor que inyectara el repositorio rompe esta prueba, que es justo
        cuando alguien deberia detenerse a pensar.
      */
      const dependencias = Object.values(
        caso as unknown as Record<string, unknown>,
      );

      for (const dependencia of dependencias) {
        expect(dependencia).not.toHaveProperty('crear');
        expect(dependencia).not.toHaveProperty('crearConPiezas');
        expect(dependencia).not.toHaveProperty('agregarPieza');
      }
    });

    it('la propuesta no tiene identificador, porque no es un recurso', async () => {
      const caso = new ExtraerDocumentacionClinicaUseCase(
        llmQueDevuelve(SALIDA_VALIDA),
      );

      const propuesta = await caso.ejecutar(
        { dictado: 'la 26 con caries en distal' },
        ODONTOLOGO,
      );

      expect(propuesta).not.toHaveProperty('id');
      expect(propuesta).not.toHaveProperty('fichaClinicaId');
    });
  });

  describe('segunda puerta: los value objects', () => {
    it('DESCARTA la pieza que no existe en FDI y la informa', async () => {
      const caso = new ExtraerDocumentacionClinicaUseCase(
        llmQueDevuelve({
          hallazgos: [
            { numeroPieza: 29, estado: 'CARIES', observacion: '' },
            { numeroPieza: 26, estado: 'CARIES', observacion: '' },
          ],
          notas: 'Revision.',
        }),
      );

      const propuesta = await caso.ejecutar(
        { dictado: 'la 29 y la 26 con caries' },
        ODONTOLOGO,
      );

      // 29 es uno de los seis huecos que el CHECK original aceptaba de mas.
      expect(propuesta.hallazgos).toHaveLength(1);
      expect(propuesta.hallazgos[0].numeroPieza.valor).toBe(26);
      expect(propuesta.piezasDescartadas).toEqual([29]);
    });

    it('no corrige la pieza invalida, la pierde', async () => {
      const caso = new ExtraerDocumentacionClinicaUseCase(
        llmQueDevuelve({
          hallazgos: [{ numeroPieza: 19, estado: 'CARIES', observacion: '' }],
          notas: 'Revision.',
        }),
      );

      const propuesta = await caso.ejecutar(
        { dictado: 'la 19 con caries' },
        ODONTOLOGO,
      );

      // Redondear 19 a 18 seria adivinar sobre un registro clinico, y el doctor
      // no tendria como notarlo. Perderlo es visible; inventarlo no.
      expect(propuesta.hallazgos).toHaveLength(0);
      expect(propuesta.piezasDescartadas).toEqual([19]);
    });

    it('un hallazgo invalido no anula los validos', async () => {
      const caso = new ExtraerDocumentacionClinicaUseCase(
        llmQueDevuelve({
          hallazgos: [
            { numeroPieza: 11, estado: 'SANA', observacion: '' },
            { numeroPieza: 99, estado: 'SANA', observacion: '' },
            { numeroPieza: 48, estado: 'AUSENTE', observacion: '' },
          ],
          notas: 'Revision completa.',
        }),
      );

      const propuesta = await caso.ejecutar(
        { dictado: 'revision completa de la boca del paciente' },
        ODONTOLOGO,
      );

      // A diferencia del triaje, la respuesta son N resultados independientes:
      // abortar obligaria a repetir el dictado y a pagar otra llamada.
      expect(propuesta.hallazgos).toHaveLength(2);
      expect(propuesta.piezasDescartadas).toEqual([99]);
    });
  });

  describe('primera puerta: la forma', () => {
    it('rechaza una salida sin la estructura pactada', async () => {
      const caso = new ExtraerDocumentacionClinicaUseCase(
        llmQueDevuelve({ cualquierCosa: true }),
      );

      await expect(
        caso.ejecutar({ dictado: 'la 26 con caries en distal' }, ODONTOLOGO),
      ).rejects.toThrow(SalidaDelModeloInvalidaError);
    });

    it('rechaza un estado fuera del vocabulario', async () => {
      const caso = new ExtraerDocumentacionClinicaUseCase(
        llmQueDevuelve({
          hallazgos: [
            { numeroPieza: 26, estado: 'NECESITA_IMPLANTE', observacion: '' },
          ],
          notas: 'Revision.',
        }),
      );

      // El enum cerrado es lo que impide que el modelo invente categorias
      // clinicas. Aqui si se rechaza entero: la forma no es negociable.
      await expect(
        caso.ejecutar({ dictado: 'la 26 necesita implante' }, ODONTOLOGO),
      ).rejects.toThrow(SalidaDelModeloInvalidaError);
    });

    it('rechaza un campo que nadie declaro', async () => {
      const caso = new ExtraerDocumentacionClinicaUseCase(
        llmQueDevuelve({
          hallazgos: [],
          notas: 'Revision.',
          // El riesgo real de ASVS V13.2.1: el modelo emitiendo un diagnostico
          // por un campo que el contrato no contempla.
          diagnostico: 'Periodontitis cronica generalizada',
        }),
      );

      await expect(
        caso.ejecutar({ dictado: 'revision de rutina del paciente' }, ODONTOLOGO),
      ).rejects.toThrow(SalidaDelModeloInvalidaError);
    });
  });

  describe('autorizacion', () => {
    it.each([
      ['SUPERADMIN', RolUsuario.SUPERADMIN],
      ['RECEPCIONISTA', RolUsuario.RECEPCIONISTA],
      ['PACIENTE', RolUsuario.PACIENTE],
    ])('%s no puede extraer: no firma actos clinicos', async (_, rol) => {
      const caso = new ExtraerDocumentacionClinicaUseCase(
        llmQueDevuelve(SALIDA_VALIDA),
      );

      await expect(
        caso.ejecutar(
          { dictado: 'la 26 con caries en distal' },
          { usuarioId: ODONTOLOGO.usuarioId, rol },
        ),
      ).rejects.toThrow(FirmaClinicaNoPermitidaError);
    });

    it('rechaza ANTES de llamar al modelo, que es lo que cuesta dinero', async () => {
      const caso = new ExtraerDocumentacionClinicaUseCase(
        llmQueDevuelve(SALIDA_VALIDA),
      );

      await expect(
        caso.ejecutar(
          { dictado: 'la 26 con caries en distal' },
          { usuarioId: ODONTOLOGO.usuarioId, rol: RolUsuario.RECEPCIONISTA },
        ),
      ).rejects.toThrow(FirmaClinicaNoPermitidaError);

      expect(enviado).toBeUndefined();
    });
  });

  describe('PII en el camino de vuelta', () => {
    it('re-sanitiza el texto que el modelo redacta', async () => {
      const caso = new ExtraerDocumentacionClinicaUseCase(
        llmQueDevuelve({
          hallazgos: [
            {
              numeroPieza: 26,
              estado: 'CARIES',
              observacion: 'avisar a juan@correo.test',
            },
          ],
          notas: 'Paciente localizable en el 71234567.',
        }),
      );

      const propuesta = await caso.ejecutar(
        { dictado: 'la 26 con caries, avisar al paciente' },
        ODONTOLOGO,
      );

      /*
        El prompt le pide al modelo que no incluya estos datos, y eso es una
        instruccion, no una garantia. Estos campos acaban en una tabla que no
        admite borrado.
      */
      expect(propuesta.hallazgos[0].observacion).not.toContain(
        'juan@correo.test',
      );
      expect(propuesta.notas).not.toContain('71234567');
      expect(propuesta.notas).toContain('[TELEFONO]');
    });

    it('no rechaza la propuesta por haber redactado: la limpia', async () => {
      const caso = new ExtraerDocumentacionClinicaUseCase(
        llmQueDevuelve({
          hallazgos: [
            { numeroPieza: 26, estado: 'CARIES', observacion: 'cara distal' },
          ],
          notas: 'Escribir a juan@correo.test',
        }),
      );

      const propuesta = await caso.ejecutar(
        { dictado: 'la 26 con caries en distal' },
        ODONTOLOGO,
      );

      // El hallazgo sigue siendo clinicamente util; tirarlo no protegeria a
      // nadie.
      expect(propuesta.hallazgos).toHaveLength(1);
      expect(propuesta.notas).toContain('[CORREO]');
    });
  });

  it('registra la procedencia: sin modelo y version, la evaluacion se mezcla', async () => {
    const caso = new ExtraerDocumentacionClinicaUseCase(
      llmQueDevuelve(SALIDA_VALIDA),
    );

    const propuesta = await caso.ejecutar(
      { dictado: 'la 26 con caries en distal' },
      ODONTOLOGO,
    );

    expect(propuesta.modelo).toBe('gemini-2.5-flash');
    expect(propuesta.versionPrompt).toBe('documentacion-v1');
  });
});
