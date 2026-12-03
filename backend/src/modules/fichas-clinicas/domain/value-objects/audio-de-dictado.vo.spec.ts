import { AudioDeDictadoInvalidoError } from '../errors/fichas-clinicas.errors';
import {
  AudioDeDictado,
  FormatoDeAudio,
  TAMANO_MAXIMO_AUDIO_BYTES,
  TAMANO_MINIMO_AUDIO_BYTES,
  formatoRealDeAudio,
  mimeDeAudioDeclaradoEsAdmisible,
} from './audio-de-dictado.vo';

/**
 * Las cabeceras de WebM y MP4 son las que produjo `MediaRecorder` en Chromium
 * el 2026-10-07, copiadas byte a byte de las grabaciones reales con las que se
 * verifico el proveedor. No son firmas de manual: son lo que va a llegar.
 */
const CABECERA_WEBM_CHROMIUM = [
  0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81,
];
const CABECERA_MP4_CHROMIUM = [
  0x00, 0x00, 0x00, 0x24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
];

/** Rellena hasta superar el minimo, conservando la cabecera. */
const audioCon = (cabecera: readonly number[], tamano = 4096): Uint8Array => {
  const bytes = new Uint8Array(tamano);
  bytes.set(cabecera);
  return bytes;
};

describe('AudioDeDictado', () => {
  describe('formato real, leido de los bytes', () => {
    it.each([
      [
        'WebM grabado por Chromium',
        CABECERA_WEBM_CHROMIUM,
        FormatoDeAudio.WEBM,
      ],
      ['MP4 grabado por Chromium', CABECERA_MP4_CHROMIUM, FormatoDeAudio.MP4],
      ['Ogg', [0x4f, 0x67, 0x67, 0x53, 0x00, 0x02], FormatoDeAudio.OGG],
      [
        'MP3 con etiqueta ID3',
        [0x49, 0x44, 0x33, 0x04, 0x00],
        FormatoDeAudio.MP3,
      ],
      [
        'MP3 sin etiqueta (MPEG-1 capa III)',
        [0xff, 0xfb, 0x90, 0x64],
        FormatoDeAudio.MP3,
      ],
    ])('reconoce %s', (_caso, cabecera, esperado) => {
      expect(formatoRealDeAudio(audioCon(cabecera))).toBe(esperado);
    });

    it('NO confunde un AAC en ADTS con un MP3, aunque empiecen igual', () => {
      // FF F1: misma sincronia de 11 bits que MP3, pero capa 00. Declararlo como
      // MP3 al proveedor seria un fallo de decodificacion facturado.
      expect(formatoRealDeAudio(audioCon([0xff, 0xf1, 0x50, 0x80]))).toBeNull();
    });

    it.each([
      ['PNG', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
      ['PDF', [0x25, 0x50, 0x44, 0x46, 0x2d]],
      [
        'WAV (no admitido: lo que graba un navegador ya es mas ligero)',
        [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45],
      ],
      ['texto plano', [...Buffer.from('La pieza 36 presenta caries')]],
    ])('rechaza %s', (_caso, cabecera) => {
      expect(formatoRealDeAudio(audioCon(cabecera))).toBeNull();
    });
  });

  describe('crear', () => {
    it('deriva el MIME de la firma, no de lo que declare el cliente', () => {
      const audio = AudioDeDictado.crear(audioCon(CABECERA_WEBM_CHROMIUM));

      expect(audio.formato).toBe(FormatoDeAudio.WEBM);
      expect(audio.mime).toBe('audio/webm');
    });

    it('rechaza un archivo que se declara audio pero no lo es', () => {
      expect(() =>
        AudioDeDictado.crear(audioCon([0x25, 0x50, 0x44, 0x46])),
      ).toThrow(AudioDeDictadoInvalidoError);
    });

    it('rechaza una grabacion vacia: pulsar y soltar no es un dictado', () => {
      expect(() =>
        AudioDeDictado.crear(
          audioCon(CABECERA_WEBM_CHROMIUM, TAMANO_MINIMO_AUDIO_BYTES - 1),
        ),
      ).toThrow(AudioDeDictadoInvalidoError);
    });

    it('rechaza por encima de 10 MiB aunque multer no lo hubiera cortado', () => {
      expect(() =>
        AudioDeDictado.crear(
          audioCon(CABECERA_WEBM_CHROMIUM, TAMANO_MAXIMO_AUDIO_BYTES + 1),
        ),
      ).toThrow(AudioDeDictadoInvalidoError);
    });

    it('acepta exactamente el maximo', () => {
      expect(
        AudioDeDictado.crear(
          audioCon(CABECERA_WEBM_CHROMIUM, TAMANO_MAXIMO_AUDIO_BYTES),
        ).formato,
      ).toBe(FormatoDeAudio.WEBM);
    });
  });

  describe('tipo declarado (filtro de puerta)', () => {
    it.each([
      'audio/webm;codecs=opus',
      'audio/mp4',
      'audio/ogg; codecs=opus',
      'audio/mpeg',
      'audio/mp3',
      'AUDIO/WEBM',
    ])('admite %s', (mime) => {
      expect(mimeDeAudioDeclaradoEsAdmisible(mime)).toBe(true);
    });

    it.each([
      'image/png',
      'application/pdf',
      'video/webm',
      'audio/wav',
      '',
      undefined,
    ])('rechaza %s', (mime) => {
      expect(mimeDeAudioDeclaradoEsAdmisible(mime)).toBe(false);
    });
  });
});
