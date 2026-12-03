import { NumeroPiezaFdiInvalidoError } from './errors/fichas-clinicas.errors';
import {
  NumeroPieza,
  PIEZAS_PERMANENTES,
} from './value-objects/numero-pieza.vo';

/**
 * Notacion FDI (ISO 3950) en el dominio.
 *
 * El bloque central de esta suite es la regresion del hallazgo H-07 de la
 * auditoria estructural del DDL: el CHECK original decia
 * `numero_pieza BETWEEN 11 AND 48`, que acepta seis valores —19, 20, 29, 30, 39
 * y 40— que no corresponden a ninguna pieza dental. Se corrigio en la base a
 * cuatro rangos por cuadrante, y este value object replica esa misma regla.
 *
 * Si alguien "simplificara" NumeroPieza.crear a un rango continuo, el CHECK de
 * PostgreSQL seguiria atrapandolo, pero el usuario recibiria un 500 en vez de un
 * 400 explicado. Estos tests fijan el reparto.
 */
describe('NumeroPieza — notacion FDI', () => {
  describe('Regresion del hallazgo H-07: los huecos entre cuadrantes', () => {
    // Estan DENTRO del rango 11..48 y aun asi no son piezas dentales. Son
    // exactamente los valores que el CHECK original dejaba pasar.
    const HUECOS = [19, 20, 29, 30, 39, 40];

    it.each(HUECOS)('rechaza %i, que esta en 11..48 pero no es una pieza', (valor) => {
      expect(() => NumeroPieza.crear(valor)).toThrow(NumeroPiezaFdiInvalidoError);
    });

    it('los seis huecos caen dentro del rango continuo que fallaba', () => {
      // Deja constancia de por que un `BETWEEN 11 AND 48` no bastaba: el test
      // anterior seria trivialmente verde si estos valores estuvieran fuera.
      for (const valor of HUECOS) {
        expect(valor).toBeGreaterThanOrEqual(11);
        expect(valor).toBeLessThanOrEqual(48);
      }
    });
  });

  describe('Piezas validas', () => {
    it('acepta las 32 piezas permanentes', () => {
      expect(PIEZAS_PERMANENTES).toHaveLength(32);

      for (const valor of PIEZAS_PERMANENTES) {
        expect(() => NumeroPieza.crear(valor)).not.toThrow();
      }
    });

    it('acepta los cuatro limites inferiores y superiores de cuadrante', () => {
      for (const valor of [11, 18, 21, 28, 31, 38, 41, 48]) {
        expect(NumeroPieza.crear(valor).valor).toBe(valor);
      }
    });
  });

  describe('Valores fuera de la notacion', () => {
    it('rechaza los cuadrantes de denticion temporal', () => {
      // 51-55, 61-65, 71-75 y 81-85 son notacion FDI legitima para dientes de
      // leche, pero el CHECK de la base no los admite. Aceptarlos aqui
      // produciria un 500 al insertar en vez de un 400 al validar.
      for (const valor of [51, 55, 61, 71, 85]) {
        expect(() => NumeroPieza.crear(valor)).toThrow(NumeroPiezaFdiInvalidoError);
      }
    });

    it('rechaza el cuadrante 0 y el 5 en adelante', () => {
      for (const valor of [1, 8, 9, 10, 50, 58, 99]) {
        expect(() => NumeroPieza.crear(valor)).toThrow(NumeroPiezaFdiInvalidoError);
      }
    });

    it('rechaza negativos y no enteros', () => {
      for (const valor of [-11, 11.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(() => NumeroPieza.crear(valor)).toThrow(NumeroPiezaFdiInvalidoError);
      }
    });

    it('el error nombra el valor recibido y los cuadrantes validos', () => {
      // La notacion FDI es un estandar publico, no informacion del sistema: el
      // mensaje puede ser explicito sin filtrar nada.
      expect(() => NumeroPieza.crear(19)).toThrow(/19/u);
      expect(() => NumeroPieza.crear(19)).toThrow(/11-18/u);
    });
  });

  describe('Descomposicion del numero', () => {
    it('separa cuadrante y posicion', () => {
      const pieza = NumeroPieza.crear(37);
      expect(pieza.cuadrante()).toBe(3);
      expect(pieza.posicion()).toBe(7);
    });

    it('los cuadrantes 1 y 2 son superiores; 3 y 4, inferiores', () => {
      expect(NumeroPieza.crear(11).esSuperior()).toBe(true);
      expect(NumeroPieza.crear(28).esSuperior()).toBe(true);
      expect(NumeroPieza.crear(31).esSuperior()).toBe(false);
      expect(NumeroPieza.crear(48).esSuperior()).toBe(false);
    });
  });

  describe('desdePersistencia no revalida', () => {
    it('admite un valor que crear rechazaria', () => {
      // Deliberado: si manana se ampliara la notacion admitida, las filas
      // escritas bajo la regla anterior tienen que seguir siendo legibles.
      // Validar en lectura convertiria un cambio de reglas en perdida de
      // historial clinico — y al ser append-only, irreparable.
      expect(() => NumeroPieza.desdePersistencia(19)).not.toThrow();
      expect(NumeroPieza.desdePersistencia(19).valor).toBe(19);
    });
  });

  describe('PIEZAS_PERMANENTES se deriva de la regla, no se escribe a mano', () => {
    it('no contiene ninguno de los huecos', () => {
      for (const hueco of [19, 20, 29, 30, 39, 40]) {
        expect(PIEZAS_PERMANENTES).not.toContain(hueco);
      }
    });

    it('cubre los cuatro cuadrantes con ocho piezas cada uno', () => {
      for (const cuadrante of [1, 2, 3, 4]) {
        const delCuadrante = PIEZAS_PERMANENTES.filter(
          (valor) => Math.floor(valor / 10) === cuadrante,
        );
        expect(delCuadrante).toHaveLength(8);
      }
    });
  });
});
