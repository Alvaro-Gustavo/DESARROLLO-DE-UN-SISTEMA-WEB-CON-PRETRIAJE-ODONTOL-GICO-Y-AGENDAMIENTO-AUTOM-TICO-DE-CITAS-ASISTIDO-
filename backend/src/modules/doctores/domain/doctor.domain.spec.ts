import { EspecialidadOdontologica as EspecialidadPrisma } from '@prisma/client';

import { ValorInvalidoError } from '../../../shared/domain/errors/domain.error';
import { Doctor, DoctorProps } from './entities/doctor.entity';
import {
  CodigoEspecialidad,
  Especialidad,
} from './value-objects/especialidad.vo';
import { NumeroColegiatura } from './value-objects/numero-colegiatura.vo';

/**
 * Pruebas del dominio de Doctores. TypeScript puro: sin Nest, sin base de
 * datos, sin HTTP. Fijan las invariantes y las decisiones de normalizacion que
 * un refactor podria deshacer sin darse cuenta.
 */

const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const USUARIO_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

const props = (parciales: Partial<DoctorProps> = {}): DoctorProps => ({
  id: ID,
  usuarioId: USUARIO_ID,
  especialidad: Especialidad.crear('Ortodoncia'),
  numeroColegiatura: NumeroColegiatura.crear('OD-1234'),
  creadoEn: new Date('2026-01-15T10:00:00.000Z'),
  ...parciales,
});

describe('NumeroColegiatura', () => {
  it('normaliza a mayusculas y elimina todos los espacios', () => {
    // Lo que hace efectivo el UNIQUE: PostgreSQL compara VARCHAR byte a byte,
    // asi que sin normalizar 'od 1234' y 'OD-1234' serian dos matriculas
    // distintas para el indice.
    expect(NumeroColegiatura.crear('  od 1234 ').valor).toBe('OD1234');
    expect(NumeroColegiatura.crear('od-1234').valor).toBe('OD-1234');
  });

  it('acepta los separadores habituales de una matricula', () => {
    expect(NumeroColegiatura.crear('OD-1234/LP').valor).toBe('OD-1234/LP');
    expect(NumeroColegiatura.crear('CO.9876').valor).toBe('CO.9876');
  });

  it('rechaza una matricula sin digitos', () => {
    // Una matricula identifica por su parte numerica.
    expect(() => NumeroColegiatura.crear('ABCDEF')).toThrow(ValorInvalidoError);
  });

  it('rechaza la cadena vacia y la demasiado corta', () => {
    expect(() => NumeroColegiatura.crear('')).toThrow(ValorInvalidoError);
    expect(() => NumeroColegiatura.crear('  ')).toThrow(ValorInvalidoError);
    expect(() => NumeroColegiatura.crear('A1')).toThrow(ValorInvalidoError);
  });

  it('rechaza mas de 50 caracteres, que es el ancho de la columna', () => {
    expect(() => NumeroColegiatura.crear('OD' + '1'.repeat(49))).toThrow(
      ValorInvalidoError,
    );
  });

  it('rechaza caracteres que no son alfanumericos ni separadores', () => {
    expect(() => NumeroColegiatura.crear('OD#1234')).toThrow(ValorInvalidoError);
    expect(() => NumeroColegiatura.crear("OD'1234")).toThrow(
      ValorInvalidoError,
    );
  });

  it('desdePersistencia NO revalida: una fila historica debe poder leerse', () => {
    // Si validara, endurecer manana el formato volveria ilegibles a los
    // doctores ya registrados, imposibles incluso de corregir.
    expect(NumeroColegiatura.desdePersistencia('formato#raro').valor).toBe(
      'formato#raro',
    );
  });
});

/**
 * Sincronia del catalogo de especialidades entre dominio y Prisma.
 *
 * Mismo criterio que el guardian de EstadoCita: el dominio declara su propio
 * enum para no depender del tipo generado por el ORM, y por tanto hace falta
 * algo que vigile que no diverjan.
 *
 * Que divergencia atrapa: anadir una especialidad al schema.prisma y olvidarla
 * en el dominio. El sintoma no seria un fallo de compilacion sino un hueco en
 * `PrismaDoctorRepository`, donde un doctor con la especialidad nueva se leeria
 * con un codigo que el catalogo del dominio no reconoce — y, peor,
 * desapareceria del filtro por especialidad de RN-23 sin que nada lo senalara.
 */
describe('Sincronia del catalogo de especialidades entre dominio y Prisma', () => {
  const clavesDominio = Object.keys(CodigoEspecialidad).sort();
  const clavesPrisma = Object.keys(EspecialidadPrisma).sort();

  it('el enum de Prisma no esta vacio', () => {
    expect(clavesPrisma.length).toBeGreaterThan(0);
  });

  it('las claves coinciden exactamente', () => {
    expect(clavesDominio).toEqual(clavesPrisma);
  });

  it('los valores coinciden exactamente', () => {
    expect(Object.values(CodigoEspecialidad).sort()).toEqual(
      Object.values(EspecialidadPrisma).sort(),
    );
  });

  it('VALORES expone el catalogo completo', () => {
    expect([...Especialidad.VALORES].sort()).toEqual(clavesPrisma);
  });
});

describe('Especialidad', () => {
  it('acepta el codigo canonico del catalogo', () => {
    expect(Especialidad.crear('ENDODONCIA').valor).toBe(
      CodigoEspecialidad.ENDODONCIA,
    );
  });

  it('acepta tambien la etiqueta legible', () => {
    // El cliente puede enviar lo que se muestra en pantalla; lo que se
    // almacena es siempre el codigo.
    expect(Especialidad.crear('Odontologia general').valor).toBe(
      CodigoEspecialidad.ODONTOLOGIA_GENERAL,
    );
  });

  it('las tres escrituras que antes eran especialidades distintas convergen', () => {
    // ESTA ES LA REGLA RN-25. Con la columna en texto libre, "Ortodoncia",
    // "ortodoncia" y "Ortodoncia" con acento eran tres valores distintos para
    // cualquier agrupacion, y el filtro por especialidad devolvia resultados
    // incompletos: el paciente concluia que no habia profesional disponible
    // cuando si lo habia. Ahora las tres producen la misma fila comparable.
    const a = Especialidad.crear('Ortodoncia');
    const b = Especialidad.crear('ORTODONCIA');
    const c = Especialidad.crear('  Ortodoncía  ');

    expect(a.valor).toBe(CodigoEspecialidad.ORTODONCIA);
    expect(a.equals(b)).toBe(true);
    expect(a.equals(c)).toBe(true);
  });

  it('rechaza lo que no pertenece al catalogo', () => {
    // Antes de RN-25 esto ENTRABA: sin catalogo, el conjunto de valores
    // validos no existia en ninguna parte del sistema y nada impedia dar de
    // alta a un doctor con la especialidad "asdf".
    expect(() => Especialidad.crear('asdf')).toThrow(ValorInvalidoError);
    expect(() => Especialidad.crear('Implantologia')).toThrow(
      ValorInvalidoError,
    );
    expect(() => Especialidad.crear('')).toThrow(ValorInvalidoError);
    expect(() => Especialidad.crear('12345')).toThrow(ValorInvalidoError);
  });

  it('rechaza los caracteres invisibles', () => {
    // Ya no hace falta una regla propia que los excluya: un valor con un salto
    // de linea o un override bidireccional no coincide con ningun codigo del
    // catalogo, de modo que el catalogo cerrado absorbe la defensa que antes
    // exigia su propia comprobacion (ASVS V7.3.1).
    expect(() => Especialidad.crear('Orto\ndoncia')).toThrow(
      ValorInvalidoError,
    );
    expect(() => Especialidad.crear('Orto‮doncia')).toThrow(
      ValorInvalidoError,
    );
  });

  it('etiqueta devuelve el texto legible, no el codigo', () => {
    expect(Especialidad.crear('ESTETICA_DENTAL').etiqueta).toBe(
      'Estetica dental',
    );
  });

  it('coincidenConTexto encuentra por fragmento del codigo y de la etiqueta', () => {
    // Recepcion escribe "endo" y espera encontrar a quien hace endodoncias.
    expect(Especialidad.coincidenConTexto('endo')).toContain(
      CodigoEspecialidad.ENDODONCIA,
    );
    // Y acierta buscando con acento, que es como se escribe de verdad.
    expect(Especialidad.coincidenConTexto('estética')).toEqual([
      CodigoEspecialidad.ESTETICA_DENTAL,
    ]);
  });

  it('coincidenConTexto devuelve vacio cuando nada coincide', () => {
    // El repositorio depende de esto: con lista vacia NO anade la condicion,
    // porque un `in: []` dejaria sin resultados tambien la busqueda por numero
    // de colegiatura, que comparte el OR.
    expect(Especialidad.coincidenConTexto('OD-1234')).toEqual([]);
    expect(Especialidad.coincidenConTexto('   ')).toEqual([]);
  });

  it('desdePersistencia NO revalida: la columna es un enum del motor', () => {
    // Una fila almacenada pertenece al catalogo por construccion. Revalidar
    // seria comprobar lo que PostgreSQL ya garantiza.
    expect(Especialidad.desdePersistencia('PROTESIS').valor).toBe(
      CodigoEspecialidad.PROTESIS,
    );
  });
});
describe('Doctor', () => {
  it('crear acepta unas props validas', () => {
    const doctor = Doctor.crear(props());

    expect(doctor.id).toBe(ID);
    expect(doctor.usuarioId).toBe(USUARIO_ID);
    expect(doctor.numeroColegiatura.valor).toBe('OD-1234');
  });

  it('crear rechaza un id que no es UUID', () => {
    expect(() => Doctor.crear(props({ id: 'no-es-uuid' }))).toThrow(
      ValorInvalidoError,
    );
  });

  it('crear rechaza un usuarioId invalido: un doctor sin cuenta no existe', () => {
    // Sin esta comprobacion el fallo aparece mucho despues, como violacion de
    // FK, con un error opaco del motor y una transaccion ya abierta.
    expect(() => Doctor.crear(props({ usuarioId: '' }))).toThrow(
      ValorInvalidoError,
    );
  });

  it('crear rechaza una fecha de creacion invalida', () => {
    expect(() => Doctor.crear(props({ creadoEn: new Date('vacio') }))).toThrow(
      ValorInvalidoError,
    );
  });

  it('reconstituir NO valida: mapea una fila ya escrita', () => {
    // La validacion es responsabilidad de la escritura; la lectura solo mapea.
    const doctor = Doctor.reconstituir(props({ id: 'id-historico-raro' }));
    expect(doctor.id).toBe('id-historico-raro');
  });

  it('actualizar devuelve una instancia nueva y no muta la original', () => {
    const original = Doctor.crear(props());
    const actualizado = original.actualizarDatosProfesionales({
      especialidad: Especialidad.crear('Endodoncia'),
    });

    expect(actualizado).not.toBe(original);
    expect(actualizado.especialidad.valor).toBe('ENDODONCIA');
    expect(original.especialidad.valor).toBe('ORTODONCIA');
  });

  it('un campo ausente en los cambios NO se toca', () => {
    const original = Doctor.crear(props());
    const actualizado = original.actualizarDatosProfesionales({
      especialidad: Especialidad.crear('Endodoncia'),
    });

    expect(actualizado.numeroColegiatura.valor).toBe('OD-1234');
  });

  it('actualizar conserva la identidad y el vinculo con la cuenta', () => {
    // Reasignar el perfil a otra cuenta cambiaria quien firma los
    // tratamientos: CambiosDoctor no expone usuarioId a proposito.
    const original = Doctor.crear(props());
    const actualizado = original.actualizarDatosProfesionales({
      numeroColegiatura: NumeroColegiatura.crear('OD-9999'),
    });

    expect(actualizado.id).toBe(original.id);
    expect(actualizado.usuarioId).toBe(original.usuarioId);
    expect(actualizado.creadoEn).toEqual(original.creadoEn);
  });

  it('perteneceA distingue al titular de cualquier otra cuenta', () => {
    const doctor = Doctor.crear(props());

    expect(doctor.perteneceA(USUARIO_ID)).toBe(true);
    expect(doctor.perteneceA('11111111-1111-4111-8111-111111111111')).toBe(
      false,
    );
  });
});
