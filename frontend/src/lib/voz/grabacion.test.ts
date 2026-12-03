import {
  elegirFormatoDeGrabacion,
  extensionDeAudio,
  formatearDuracion,
  incorporarTranscripcion,
} from './grabacion';

describe('elegirFormatoDeGrabacion', () => {
  it('prefiere WebM/Opus cuando el navegador lo admite (Chrome, Edge, Firefox)', () => {
    expect(elegirFormatoDeGrabacion(() => true)).toBe('audio/webm;codecs=opus');
  });

  it('cae a MP4 en un navegador que no graba WebM (Safari)', () => {
    const safari = (mime: string) => mime.startsWith('audio/mp4');

    expect(elegirFormatoDeGrabacion(safari)).toBe('audio/mp4');
  });

  it('usa Ogg en un Firefox antiguo', () => {
    const firefoxAntiguo = (mime: string) => mime.startsWith('audio/ogg');

    expect(elegirFormatoDeGrabacion(firefoxAntiguo)).toBe('audio/ogg;codecs=opus');
  });

  it('devuelve undefined si no admite ninguno: elige el navegador', () => {
    expect(elegirFormatoDeGrabacion(() => false)).toBeUndefined();
  });
});

describe('extensionDeAudio', () => {
  it.each([
    ['audio/webm;codecs=opus', 'webm'],
    ['audio/mp4;codecs=opus', 'm4a'],
    ['audio/ogg', 'ogg'],
    ['audio/mpeg', 'mp3'],
    ['', 'webm'],
  ])('%s → .%s', (mime, extension) => {
    expect(extensionDeAudio(mime)).toBe(extension);
  });
});

describe('incorporarTranscripcion', () => {
  it('en un dictado vacio, la transcripcion es el dictado', () => {
    expect(incorporarTranscripcion('', '  La pieza 36.  ')).toBe('La pieza 36.');
  });

  it('AÑADE a lo que ya habia, no lo reemplaza', () => {
    // Dos tandas de dictado, o una parte tecleada y otra hablada.
    expect(incorporarTranscripcion('La 11 obturada.', 'La 36 con caries.')).toBe(
      'La 11 obturada. La 36 con caries.',
    );
  });

  it('no duplica espacios en la union', () => {
    expect(incorporarTranscripcion('La 11 obturada.   ', ' La 36.')).toBe(
      'La 11 obturada. La 36.',
    );
  });

  it('una transcripcion vacia —audio en silencio— no toca lo escrito', () => {
    expect(incorporarTranscripcion('La 11 obturada.', '   ')).toBe(
      'La 11 obturada.',
    );
  });
});

describe('formatearDuracion', () => {
  it.each([
    [0, '0:00'],
    [9, '0:09'],
    [75, '1:15'],
    [180, '3:00'],
    [59.9, '0:59'],
  ])('%s s → %s', (segundos, texto) => {
    expect(formatearDuracion(segundos)).toBe(texto);
  });
});
