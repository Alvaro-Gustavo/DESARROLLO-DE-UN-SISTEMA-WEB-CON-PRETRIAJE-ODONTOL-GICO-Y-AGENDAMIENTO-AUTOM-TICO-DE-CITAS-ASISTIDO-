import {
  PATRON_UUID_V4,
  hayErrores,
  validarAltaDePaciente,
  validarDatosDelPaciente,
} from './paciente';

/**
 * Validacion del padron.
 *
 * DOS DE ESTAS PRUEBAS CUBREN DEFECTOS QUE YA OCURRIERON, y por eso se escriben
 * primero:
 *
 *   1. El UUID `44444444-4444-4444-4444-444444444444` parece valido y no lo es.
 *      Su digito de VARIANTE es `4` cuando solo admite 8, 9, a o b. Una
 *      comprobacion anterior miro solo el digito de version y declaro «0
 *      identificadores invalidos» sobre un padron que tenia uno.
 *   2. `new Date('2026-02-31')` no lanza: desborda al 3 de marzo. Sin
 *      comprobarlo, un 31 de febrero llegaria al backend convertido en otra
 *      fecha — peor que un rechazo, porque nadie se entera.
 */
describe('PATRON_UUID_V4', () => {
  it('acepta un UUID v4 legitimo', () => {
    expect(PATRON_UUID_V4.test('d2b84113-36c6-4876-977c-482f659941f7')).toBe(
      true,
    );
  });

  it('RECHAZA el identificador sembrado que parece v4 y no lo es', () => {
    // Version correcta (4), variante incorrecta (4 en vez de 8/9/a/b).
    expect(PATRON_UUID_V4.test('44444444-4444-4444-4444-444444444444')).toBe(
      false,
    );
  });

  it('rechaza una version distinta de 4 aunque la variante sea valida', () => {
    expect(PATRON_UUID_V4.test('d2b84113-36c6-1876-977c-482f659941f7')).toBe(
      false,
    );
  });

  it.each(['8', '9', 'a', 'b'])('acepta la variante %s', (variante) => {
    expect(
      PATRON_UUID_V4.test(`d2b84113-36c6-4876-${variante}77c-482f659941f7`),
    ).toBe(true);
  });

  it('rechaza cadenas con la forma rota', () => {
    expect(PATRON_UUID_V4.test('')).toBe(false);
    expect(PATRON_UUID_V4.test('no-es-un-uuid')).toBe(false);
    // Un segmento de mas.
    expect(
      PATRON_UUID_V4.test('d2b84113-36c6-4876-977c-482f659941f7-extra'),
    ).toBe(false);
  });
});

describe('validarDatosDelPaciente', () => {
  const AHORA = new Date('2026-09-25T12:00:00.000Z');
  const validos = {
    nombreCompleto: 'Maria Fernanda Rojas',
    fechaNacimiento: '1990-05-14',
    telefonoContacto: '71234567',
  };

  it('no encuentra errores en datos correctos', () => {
    expect(hayErrores(validarDatosDelPaciente(validos, AHORA))).toBe(false);
  });

  it('exige al menos dos caracteres en el nombre', () => {
    const errores = validarDatosDelPaciente(
      { ...validos, nombreCompleto: 'A' },
      AHORA,
    );
    expect(errores.nombreCompleto).toBeDefined();
  });

  it('no cuenta los espacios del borde como nombre', () => {
    const errores = validarDatosDelPaciente(
      { ...validos, nombreCompleto: '   ' },
      AHORA,
    );
    expect(errores.nombreCompleto).toBeDefined();
  });

  it('RECHAZA una fecha que no existe aunque tenga el formato correcto', () => {
    // 2026 no es bisiesto y febrero no tiene 31 dias.
    const treintaYUnoDeFebrero = validarDatosDelPaciente(
      { ...validos, fechaNacimiento: '2026-02-31' },
      AHORA,
    );
    expect(treintaYUnoDeFebrero.fechaNacimiento).toBeDefined();

    const veintinueveDeFebreroNoBisiesto = validarDatosDelPaciente(
      { ...validos, fechaNacimiento: '2026-02-29' },
      AHORA,
    );
    expect(veintinueveDeFebreroNoBisiesto.fechaNacimiento).toBeDefined();
  });

  it('acepta el 29 de febrero de un ano bisiesto', () => {
    const errores = validarDatosDelPaciente(
      { ...validos, fechaNacimiento: '2024-02-29' },
      AHORA,
    );
    expect(errores.fechaNacimiento).toBeUndefined();
  });

  it('RECHAZA una fecha de nacimiento futura', () => {
    /*
      El backend NO comprueba esto: `@IsISO8601` acepta cualquier fecha valida.
      Se rechaza aqui porque una fecha futura produce una edad negativa que el
      sistema mostraria sin protestar, y teclear mal el ano es el error mas
      comun de este formulario.
    */
    const errores = validarDatosDelPaciente(
      { ...validos, fechaNacimiento: '2027-01-01' },
      AHORA,
    );
    expect(errores.fechaNacimiento).toBeDefined();
  });

  it('acepta el dia de hoy como fecha de nacimiento', () => {
    // Un recien nacido es un paciente posible; el limite es estrictamente futuro.
    const errores = validarDatosDelPaciente(
      { ...validos, fechaNacimiento: '2026-09-25' },
      AHORA,
    );
    expect(errores.fechaNacimiento).toBeUndefined();
  });

  it('rechaza formatos de fecha que no sean AAAA-MM-DD', () => {
    for (const fecha of ['14/05/1990', '1990-5-14', '90-05-14']) {
      expect(
        validarDatosDelPaciente({ ...validos, fechaNacimiento: fecha }, AHORA)
          .fechaNacimiento,
      ).toBeDefined();
    }
  });

  it('acepta el telefono vacio: es opcional', () => {
    const errores = validarDatosDelPaciente(
      { ...validos, telefonoContacto: '' },
      AHORA,
    );
    expect(errores.telefonoContacto).toBeUndefined();
  });

  it('rechaza un telefono mas largo que el limite del backend', () => {
    const errores = validarDatosDelPaciente(
      { ...validos, telefonoContacto: '1'.repeat(21) },
      AHORA,
    );
    expect(errores.telefonoContacto).toBeDefined();
  });
});

describe('validarAltaDePaciente', () => {
  const AHORA = new Date('2026-09-25T12:00:00.000Z');
  const base = {
    nombreCompleto: 'Maria Fernanda Rojas',
    fechaNacimiento: '1990-05-14',
    telefonoContacto: '71234567',
    usuarioId: 'd2b84113-36c6-4876-977c-482f659941f7',
  };

  it('no encuentra errores en un alta correcta', () => {
    expect(hayErrores(validarAltaDePaciente(base, AHORA))).toBe(false);
  });

  it('exige la cuenta a la que colgar la ficha', () => {
    const errores = validarAltaDePaciente({ ...base, usuarioId: '' }, AHORA);
    expect(errores.usuarioId).toBeDefined();
  });

  it('rechaza un usuarioId que no es UUID v4', () => {
    const errores = validarAltaDePaciente(
      { ...base, usuarioId: '44444444-4444-4444-4444-444444444444' },
      AHORA,
    );
    expect(errores.usuarioId).toBeDefined();
  });

  it('acumula el error de la cuenta SIN perder los de los datos', () => {
    /*
      Que un campo falle no debe ocultar los demas: quien rellena el formulario
      tiene que ver todo lo que le falta de una vez, no descubrirlo de uno en uno.
    */
    const errores = validarAltaDePaciente(
      { ...base, usuarioId: 'roto', nombreCompleto: 'A' },
      AHORA,
    );
    expect(errores.usuarioId).toBeDefined();
    expect(errores.nombreCompleto).toBeDefined();
  });
});

describe('hayErrores', () => {
  it('es falso para un objeto sin campos', () => {
    expect(hayErrores({})).toBe(false);
  });

  it('es falso cuando todos los campos son undefined', () => {
    expect(hayErrores({ nombreCompleto: undefined })).toBe(false);
  });

  it('es verdadero en cuanto hay un mensaje', () => {
    expect(hayErrores({ nombreCompleto: 'falta' })).toBe(true);
  });
});
