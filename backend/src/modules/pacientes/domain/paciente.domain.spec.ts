import { ValorInvalidoError } from '../../../shared/domain/errors/domain.error';
import { Paciente } from './entities/paciente.entity';
import { FechaNacimiento } from './value-objects/fecha-nacimiento.vo';
import { NombreCompleto } from './value-objects/nombre-completo.vo';
import { TelefonoContacto } from './value-objects/telefono-contacto.vo';

/**
 * Pruebas del dominio de Pacientes.
 *
 * Son unitarias de verdad: no arrancan Nest, no tocan PostgreSQL y no conocen
 * HTTP. Si alguna necesitara alguna de esas tres cosas, seria la senal de que
 * una regla de negocio se ha escapado a otra capa.
 */

/** Instante fijo para todo el archivo: el dominio nunca lee el reloj solo. */
const AHORA = new Date('2026-09-16T15:00:00.000Z');

describe('NombreCompleto', () => {
  it('colapsa los espacios sobrantes en vez de rechazar la entrada', () => {
    const nombre = NombreCompleto.crear('  Maria   Elena   Quispe  ');

    expect(nombre.valor).toBe('Maria Elena Quispe');
  });

  it('normaliza a NFC para que dos formas de la misma tilde sean iguales', () => {
    // U+0301 es el acento agudo combinante: la e seguida de ese caracter se
    // ve igual que 'e con tilde' pero es otra cadena byte a byte. Se construye
    // asi, y no con el literal, porque en el editor son indistinguibles.
    const acentoCombinante = String.fromCodePoint(0x0301);
    const descompuesto = NombreCompleto.crear(`Jose${acentoCombinante} Vaca`);
    const precompuesto = NombreCompleto.crear('Jos' + String.fromCodePoint(0x00e9) + ' Vaca');

    expect(descompuesto.valor).toBe(precompuesto.valor);
    expect(descompuesto.equals(precompuesto)).toBe(true);
  });

  it('acepta apellidos con apostrofe y guion', () => {
    expect(() => NombreCompleto.crear("Ana Ch'uqi-Mamani")).not.toThrow();
  });

  it('rechaza un salto de linea, que permitiria falsear una linea de log', () => {
    expect(() => NombreCompleto.crear('Ana\nadmin')).toThrow(ValorInvalidoError);
  });

  it('rechaza una entrada sin ninguna letra', () => {
    expect(() => NombreCompleto.crear('12345')).toThrow(ValorInvalidoError);
  });

  it('rechaza un nombre mas largo que la columna', () => {
    expect(() => NombreCompleto.crear('a'.repeat(201))).toThrow(
      ValorInvalidoError,
    );
  });
});

describe('FechaNacimiento', () => {
  it('guarda la fecha a medianoche UTC, sin arrastrar la zona local', () => {
    const fecha = FechaNacimiento.crear('1990-05-20', AHORA);

    expect(fecha.valor.toISOString()).toBe('1990-05-20T00:00:00.000Z');
    expect(fecha.toISO()).toBe('1990-05-20');
  });

  it('rechaza una fecha que no existe en el calendario', () => {
    // Date.UTC la convertiria en silencio al 2 de marzo.
    expect(() => FechaNacimiento.crear('2026-02-30', AHORA)).toThrow(
      ValorInvalidoError,
    );
  });

  it('rechaza hoy y cualquier fecha futura', () => {
    expect(() => FechaNacimiento.crear('2026-09-16', AHORA)).toThrow(
      ValorInvalidoError,
    );
    expect(() => FechaNacimiento.crear('2026-09-17', AHORA)).toThrow(
      ValorInvalidoError,
    );
  });

  it('rechaza una edad inverosimil', () => {
    expect(() => FechaNacimiento.crear('1850-01-01', AHORA)).toThrow(
      ValorInvalidoError,
    );
  });

  it('rechaza un formato que no sea AAAA-MM-DD', () => {
    expect(() => FechaNacimiento.crear('20/05/1990', AHORA)).toThrow(
      ValorInvalidoError,
    );
  });

  it('cuenta anios cumplidos, no aproximados por division', () => {
    const vispera = FechaNacimiento.crear('2008-09-17', AHORA);
    const cumpleHoy = FechaNacimiento.crear('2008-09-16', AHORA);

    expect(vispera.edadEnAnios(AHORA)).toBe(17);
    expect(cumpleHoy.edadEnAnios(AHORA)).toBe(18);
  });

  it('calcula bien la edad de quien nacio un 29 de febrero', () => {
    const bisiesto = FechaNacimiento.crear('2004-02-29', AHORA);

    expect(bisiesto.edadEnAnios(AHORA)).toBe(22);
  });

  it('al reconstruir desde la base no revalida las reglas de negocio', () => {
    // Una fila historica con una fecha que hoy no se aceptaria debe poder
    // LEERSE; si no, el paciente quedaria inaccesible incluso para corregirlo.
    const historica = new Date('1800-01-01T00:00:00.000Z');

    expect(() => FechaNacimiento.desdePersistencia(historica)).not.toThrow();
  });
});

describe('TelefonoContacto', () => {
  it('acepta los separadores habituales al dictar un numero', () => {
    expect(TelefonoContacto.crear(' +591 7123 4567 ').valor).toBe(
      '+591 7123 4567',
    );
  });

  it('rechaza un numero con menos digitos de los que puede tener un telefono', () => {
    expect(() => TelefonoContacto.crear('12345')).toThrow(ValorInvalidoError);
  });

  it('rechaza letras', () => {
    expect(() => TelefonoContacto.crear('7123 4567 ext')).toThrow(
      ValorInvalidoError,
    );
  });

  it('rechaza la cadena vacia: la ausencia de telefono se representa con null', () => {
    expect(() => TelefonoContacto.crear('   ')).toThrow(ValorInvalidoError);
  });
});

describe('Paciente', () => {
  const crearPaciente = (fechaNacimiento: string, telefono: string | null) =>
    new Paciente({
      id: '11111111-1111-4111-8111-111111111111',
      usuarioId: '22222222-2222-4222-8222-222222222222',
      nombreCompleto: NombreCompleto.crear('Maria Elena Quispe'),
      fechaNacimiento: FechaNacimiento.crear(fechaNacimiento, AHORA),
      telefonoContacto:
        telefono === null ? null : TelefonoContacto.crear(telefono),
      creadoEn: AHORA,
    });

  it('distingue al menor de edad del mayor por anios cumplidos', () => {
    expect(crearPaciente('2008-09-17', null).esMenorDeEdad(AHORA)).toBe(true);
    expect(crearPaciente('2008-09-16', null).esMenorDeEdad(AHORA)).toBe(false);
  });

  it('actualizar devuelve una instancia nueva y deja intacta la original', () => {
    const original = crearPaciente('1990-05-20', '+591 7123 4567');

    const actualizado = original.actualizarDatosPersonales({
      nombreCompleto: NombreCompleto.crear('Maria Elena Quispe de Vaca'),
    });

    expect(actualizado).not.toBe(original);
    expect(original.nombreCompleto.valor).toBe('Maria Elena Quispe');
    expect(actualizado.nombreCompleto.valor).toBe('Maria Elena Quispe de Vaca');
  });

  it('un campo ausente no se toca: actualizar el nombre no borra el telefono', () => {
    const original = crearPaciente('1990-05-20', '+591 7123 4567');

    const actualizado = original.actualizarDatosPersonales({
      nombreCompleto: NombreCompleto.crear('Maria E. Quispe'),
    });

    expect(actualizado.telefonoContacto?.valor).toBe('+591 7123 4567');
  });

  it('null si borra el telefono, que es lo que lo distingue de ausente', () => {
    const original = crearPaciente('1990-05-20', '+591 7123 4567');

    const actualizado = original.actualizarDatosPersonales({
      telefonoContacto: null,
    });

    expect(actualizado.telefonoContacto).toBeNull();
  });

  it('no expone forma de cambiar la cuenta a la que pertenece la ficha', () => {
    const original = crearPaciente('1990-05-20', null);

    const actualizado = original.actualizarDatosPersonales({
      nombreCompleto: NombreCompleto.crear('Otro Nombre'),
    });

    expect(actualizado.usuarioId).toBe(original.usuarioId);
    expect(actualizado.id).toBe(original.id);
    expect(actualizado.creadoEn).toBe(original.creadoEn);
  });
});
