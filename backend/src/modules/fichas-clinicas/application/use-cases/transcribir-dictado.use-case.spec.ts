import { Logger } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import {
  AsistenteNoDisponibleError,
  SalidaDelModeloInvalidaError,
} from '../../../ia/domain/errors/ia.errors';
import type {
  PeticionTranscripcion,
  TranscriptorPort,
} from '../../../ia/domain/ports/transcriptor.port';
import { MAX_TRANSCRIPCION } from '../../domain/contrato-transcripcion';
import {
  AudioDeDictadoInvalidoError,
  FirmaClinicaNoPermitidaError,
} from '../../domain/errors/fichas-clinicas.errors';
import { TranscribirDictadoUseCase } from './transcribir-dictado.use-case';

/**
 * Lo que importa aqui: que solo un odontologo llegue al proveedor, que al
 * proveedor solo llegue un audio verificado y declarado con el tipo de SUS
 * bytes, y que la salida del modelo se valide como cualquier otra.
 */
describe('TranscribirDictadoUseCase', () => {
  const ODONTOLOGO: Solicitante = {
    usuarioId: '11111111-1111-4111-8111-111111111111',
    rol: RolUsuario.ODONTOLOGO,
  };

  /** Cabecera EBML de un WebM real, rellenada hasta un tamano plausible. */
  const WEBM = (() => {
    const bytes = new Uint8Array(4096);
    bytes.set([0x1a, 0x45, 0xdf, 0xa3]);
    return bytes;
  })();

  let enviado: PeticionTranscripcion | undefined;
  let llamadas: number;

  function transcriptorQueDevuelve(
    datos: Record<string, unknown>,
  ): TranscriptorPort {
    return {
      transcribirAudio: (peticion) => {
        enviado = peticion;
        llamadas += 1;
        return Promise.resolve({ datos, modelo: 'modelo-de-prueba' });
      },
    };
  }

  beforeEach(() => {
    enviado = undefined;
    llamadas = 0;
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('devuelve solo el texto transcrito', async () => {
    const caso = new TranscribirDictadoUseCase(
      transcriptorQueDevuelve({
        transcripcion: '  La pieza 36 presenta caries.  ',
      }),
    );

    await expect(caso.ejecutar(WEBM, ODONTOLOGO)).resolves.toEqual({
      texto: 'La pieza 36 presenta caries.',
    });
  });

  it('declara al proveedor el tipo derivado de la firma', async () => {
    const caso = new TranscribirDictadoUseCase(
      transcriptorQueDevuelve({ transcripcion: 'texto' }),
    );

    await caso.ejecutar(WEBM, ODONTOLOGO);

    expect(enviado?.mime).toBe('audio/webm');
    expect(enviado?.audio).toBe(WEBM);
    // El freno de coste de la salida viaja siempre.
    expect(enviado?.maxTokens).toBeGreaterThan(0);
  });

  it('una transcripcion vacia es valida: el audio era silencio', async () => {
    const caso = new TranscribirDictadoUseCase(
      transcriptorQueDevuelve({ transcripcion: '' }),
    );

    await expect(caso.ejecutar(WEBM, ODONTOLOGO)).resolves.toEqual({
      texto: '',
    });
  });

  describe('autorizacion', () => {
    it.each([
      RolUsuario.SUPERADMIN,
      RolUsuario.RECEPCIONISTA,
      RolUsuario.PACIENTE,
    ])('%s no llega al proveedor: cada llamada se factura', async (rol) => {
      const caso = new TranscribirDictadoUseCase(
        transcriptorQueDevuelve({ transcripcion: 'x' }),
      );

      await expect(
        caso.ejecutar(WEBM, { usuarioId: ODONTOLOGO.usuarioId, rol }),
      ).rejects.toThrow(FirmaClinicaNoPermitidaError);
      expect(llamadas).toBe(0);
    });

    it('el rol se comprueba ANTES que el audio', async () => {
      // A quien no puede transcribir no se le dice si su archivo era valido.
      const caso = new TranscribirDictadoUseCase(
        transcriptorQueDevuelve({ transcripcion: 'x' }),
      );

      await expect(
        caso.ejecutar(new Uint8Array(10), {
          usuarioId: ODONTOLOGO.usuarioId,
          rol: RolUsuario.RECEPCIONISTA,
        }),
      ).rejects.toThrow(FirmaClinicaNoPermitidaError);
    });
  });

  it('un archivo que no es audio se rechaza sin gastar la llamada', async () => {
    const caso = new TranscribirDictadoUseCase(
      transcriptorQueDevuelve({ transcripcion: 'x' }),
    );
    const pdf = new Uint8Array(4096);
    pdf.set([0x25, 0x50, 0x44, 0x46]);

    await expect(caso.ejecutar(pdf, ODONTOLOGO)).rejects.toThrow(
      AudioDeDictadoInvalidoError,
    );
    expect(llamadas).toBe(0);
  });

  describe('la salida del modelo se valida como una entrada', () => {
    it.each([
      ['prosa en vez del objeto', { texto: 'Aqui tiene la transcripcion' }],
      ['un campo que nadie declaro', { transcripcion: 'x', resumen: 'caries' }],
      ['un tipo equivocado', { transcripcion: 36 }],
      [
        'una salida desbocada',
        { transcripcion: 'a'.repeat(MAX_TRANSCRIPCION + 1) },
      ],
    ])(
      'rechaza %s con el error que el filtro mapea a 502',
      async (_caso, datos) => {
        const caso = new TranscribirDictadoUseCase(
          transcriptorQueDevuelve(datos),
        );

        await expect(caso.ejecutar(WEBM, ODONTOLOGO)).rejects.toThrow(
          SalidaDelModeloInvalidaError,
        );
      },
    );

    it('el mensaje del error no repite lo que devolvio el modelo', async () => {
      const caso = new TranscribirDictadoUseCase(
        transcriptorQueDevuelve({ transcripcion: 'x', resumen: 'pulpitis' }),
      );

      await expect(caso.ejecutar(WEBM, ODONTOLOGO)).rejects.not.toThrow(
        /pulpitis/,
      );
    });
  });

  it('propaga la indisponibilidad del proveedor tal cual (503)', async () => {
    const caso = new TranscribirDictadoUseCase({
      transcribirAudio: () => Promise.reject(new AsistenteNoDisponibleError()),
    });

    await expect(caso.ejecutar(WEBM, ODONTOLOGO)).rejects.toThrow(
      AsistenteNoDisponibleError,
    );
  });
});
