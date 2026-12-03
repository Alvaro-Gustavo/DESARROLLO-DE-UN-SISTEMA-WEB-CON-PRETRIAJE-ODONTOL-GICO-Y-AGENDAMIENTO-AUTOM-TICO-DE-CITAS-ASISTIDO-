import { sanitizarPii } from './sanitizador-pii';

/**
 * El riesgo de un sanitizador tiene dos caras y ambas se prueban aqui:
 * que deje pasar PII (falso negativo) y que destroce datos clinicos legitimos
 * al confundirlos con PII (falso positivo).
 *
 * La segunda es la que suele olvidarse, y en este dominio es grave: si el
 * sanitizador se comiera el "36" de "me duele la pieza 36", el clasificador
 * recibiria una frase sin el dato que necesita.
 */
describe('sanitizarPii', () => {
  describe('lo que SI redacta', () => {
    it('sustituye un correo conservando la frase legible', () => {
      const { texto, redacciones } = sanitizarPii(
        'escribime a ana.perez@clinica.com.bo si hace falta',
      );

      expect(texto).toBe('escribime a [CORREO] si hace falta');
      expect(redacciones.EMAIL).toBe(1);
    });

    it('sustituye un movil boliviano con y sin prefijo', () => {
      expect(sanitizarPii('llamame al 71234567').texto).toBe(
        'llamame al [TELEFONO]',
      );
      expect(sanitizarPii('mi numero es +591 71234567').texto).toBe(
        'mi numero es [TELEFONO]',
      );
    });

    it('sustituye una cedula de identidad con extension', () => {
      const { texto, redacciones } = sanitizarPii('mi CI es 1234567 LP');

      expect(texto).toBe('mi CI es [DOCUMENTO]');
      expect(redacciones.DOCUMENTO).toBe(1);
    });

    it('sustituye fechas y enlaces', () => {
      const { texto } = sanitizarPii('desde el 12/05/2024, ver https://x.test/a');

      expect(texto).toBe('desde el [FECHA], ver [ENLACE]');
    });

    it('cuenta varios hallazgos de la misma categoria', () => {
      const { redacciones, huboRedacciones } = sanitizarPii(
        'a@b.test y c@d.test',
      );

      expect(redacciones.EMAIL).toBe(2);
      expect(huboRedacciones).toBe(true);
    });
  });

  describe('lo que NO debe tocar', () => {
    it('conserva los numeros de pieza dental FDI', () => {
      // Es el dato que el clasificador y la extraccion clinica necesitan leer.
      const frase = 'me duele la pieza 36 y tambien la 11';

      expect(sanitizarPii(frase).texto).toBe(frase);
      expect(sanitizarPii(frase).huboRedacciones).toBe(false);
    });

    it('conserva cantidades y duraciones pequenas', () => {
      const frase = 'hace 3 dias, con 2 episodios de 15 minutos';

      expect(sanitizarPii(frase).texto).toBe(frase);
    });

    it('deja intacto un sintoma sin datos personales', () => {
      const frase =
        'tengo dolor punzante en la muela de abajo a la derecha al masticar';

      expect(sanitizarPii(frase).texto).toBe(frase);
      expect(sanitizarPii(frase).huboRedacciones).toBe(false);
    });
  });

  describe('contrato del resultado', () => {
    it('nunca devuelve el valor redactado, solo el recuento', () => {
      const resultado = sanitizarPii('mi correo es secreto@ejemplo.test');

      // Auditar que la sanitizacion ocurrio no puede reintroducir el dato.
      expect(JSON.stringify(resultado)).not.toContain('secreto@ejemplo.test');
      expect(resultado.redacciones.EMAIL).toBe(1);
    });

    it('un texto vacio no rompe nada', () => {
      const { texto, huboRedacciones } = sanitizarPii('');

      expect(texto).toBe('');
      expect(huboRedacciones).toBe(false);
    });

    it('es idempotente: sanitizar lo ya sanitizado no cambia nada', () => {
      const unaVez = sanitizarPii('escribe a a@b.test');
      const dosVeces = sanitizarPii(unaVez.texto);

      expect(dosVeces.texto).toBe(unaVez.texto);
      expect(dosVeces.huboRedacciones).toBe(false);
    });
  });
});
