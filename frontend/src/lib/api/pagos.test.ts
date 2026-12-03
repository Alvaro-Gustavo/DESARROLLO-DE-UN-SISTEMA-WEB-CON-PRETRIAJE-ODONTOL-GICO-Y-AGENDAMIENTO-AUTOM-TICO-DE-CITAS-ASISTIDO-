import { CABECERA_IDEMPOTENCIA, nuevaClaveDeIdempotencia } from './pagos';

/*
  PRUEBAS DE LA CLAVE DE IDEMPOTENCIA.

  Lo que justifica probar un generador de UUID: no se prueba el azar, se prueba
  que la clave SALGA en los dos contextos en los que recepcion abre la aplicacion.
  `crypto.randomUUID` existe solo en contexto seguro, asi que abrir el mostrador
  por la IP de la red del consultorio deja el camino principal sin funcion y
  activa el respaldo. Si el respaldo estuviera mal, el fallo apareceria justo ahi
  —en la pantalla de cobro, en el consultorio— y no en desarrollo.

  Tambien se fija el FORMATO, porque no es cosmetico: el value object del dominio
  exige de 8 a 120 caracteres de `[A-Za-z0-9:_-]`, y un separador distinto
  —espacios, llaves, comillas— seria rechazado con un 400 que el filtro global
  convierte en «Solicitud invalida», sin pista de la causa.
*/

const FORMA_DE_UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/** Lo que el value object del backend acepta, replicado aqui a proposito. */
const ALFABETO_DEL_DOMINIO = /^[A-Za-z0-9:_-]+$/u;

describe('nuevaClaveDeIdempotencia', () => {
  it('produce un UUID v4 con la forma canonica', () => {
    expect(nuevaClaveDeIdempotencia()).toMatch(FORMA_DE_UUID_V4);
  });

  it('cabe en lo que el dominio acepta: alfabeto y longitud', () => {
    const clave = nuevaClaveDeIdempotencia();

    expect(clave).toMatch(ALFABETO_DEL_DOMINIO);
    expect(clave.length).toBeGreaterThanOrEqual(8);
    expect(clave.length).toBeLessThanOrEqual(120);
  });

  /*
    DOS LLAMADAS SON DOS INTENTOS DISTINTOS. Es la mitad del contrato: si
    devolviera la misma cadena, el segundo cobro del dia se tomaria por una
    repeticion del primero y NO se cobraria. La otra mitad —que un mismo intento
    reutilice su clave— no es cosa de esta funcion sino de quien la llama una sola
    vez al abrir el dialogo.
  */
  it('no repite la clave entre llamadas', () => {
    const claves = new Set(
      Array.from({ length: 200 }, () => nuevaClaveDeIdempotencia()),
    );

    expect(claves.size).toBe(200);
  });

  describe('sin `crypto.randomUUID` (contexto no seguro)', () => {
    /*
      SE TAPA CON UNA PROPIEDAD PROPIA, NO SE BORRA.

      `randomUUID` no es una propiedad del objeto `crypto`: vive en
      `Crypto.prototype`, asi que `delete crypto.randomUUID` no quita nada y la
      funcion sigue resolviendose por la cadena de prototipos. La primera version
      de esta prueba lo intentaba asi y pasaba por el camino principal creyendo
      estar probando el respaldo — una prueba verde que no probaba nada.

      Definir una propiedad propia con valor `undefined` si cambia lo que el
      codigo observa, que es lo unico que importa aqui: `typeof
      crypto.randomUUID` da 'undefined', igual que en un contexto no seguro de
      verdad. Al retirarla, la del prototipo vuelve a asomar.
    */
    beforeEach(() => {
      Object.defineProperty(crypto, 'randomUUID', {
        value: undefined,
        configurable: true,
        writable: true,
      });
    });

    afterEach(() => {
      Reflect.deleteProperty(crypto, 'randomUUID');
    });

    it('sigue produciendo un UUID v4 valido', () => {
      expect(crypto.randomUUID).toBeUndefined();
      expect(nuevaClaveDeIdempotencia()).toMatch(FORMA_DE_UUID_V4);
    });

    it('tampoco repite claves por el camino de respaldo', () => {
      const claves = new Set(
        Array.from({ length: 200 }, () => nuevaClaveDeIdempotencia()),
      );

      expect(claves.size).toBe(200);
    });
  });
});

describe('CABECERA_IDEMPOTENCIA', () => {
  /*
    EL NOMBRE ESTA FIJADO porque es un contrato con el decorador del backend. HTTP
    no distingue mayusculas, asi que cambiarlo no rompería nada hoy; lo que esta
    prueba impide es que se cambie por otro NOMBRE —`X-Idempotency-Key`, por
    ejemplo— y el servidor deje de encontrarla, con el efecto de que cada reintento
    volviera a cobrar.
  */
  it('es la cabecera que el backend lee', () => {
    expect(CABECERA_IDEMPOTENCIA.toLowerCase()).toBe('idempotency-key');
  });
});
