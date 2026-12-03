import { ValorInvalidoError } from '../../../shared/domain/errors/domain.error';
import { Dinero } from '../../../shared/domain/value-objects/dinero.vo';
import { TipoTratamiento } from './entities/tipo-tratamiento.entity';
import {
  ActualizacionVaciaError,
  DuracionDeTratamientoInvalidaError,
  NombreDeTratamientoInvalidoError,
} from './errors/tipos-tratamiento.errors';
import { DuracionTratamiento } from './value-objects/duracion-tratamiento.vo';
import { NombreTratamiento } from './value-objects/nombre-tratamiento.vo';

/**
 * Pruebas de la capa de dominio del catalogo. Sin Nest, sin Prisma, sin HTTP.
 *
 * Tres bloques concentran lo que de verdad importa:
 *
 *   - La NORMALIZACION del nombre, porque es la mitad de una clave unica: lo que
 *     esta clase decida es lo que decide si dos filas son el mismo tratamiento.
 *   - Los limites de la DURACION, porque un cero colado hasta la agenda produce
 *     un rango vacio que el EXCLUDE de Postgres no puede detectar como solape.
 *   - La BAJA LOGICA, que es lo que sustituye al borrado en todo el modulo.
 */

const UUID_A = '11111111-1111-4111-8111-111111111111';
const UUID_DOCTOR = '22222222-2222-4222-8222-222222222222';
const UUID_OTRO_DOCTOR = '33333333-3333-4333-8333-333333333333';

const unTipo = (
  sobrescribir: Partial<{
    nombre: string;
    precio: string;
    minutos: number;
    activo: boolean;
    doctorId: string;
  }> = {},
): TipoTratamiento =>
  TipoTratamiento.crear({
    id: UUID_A,
    doctorId: sobrescribir.doctorId ?? UUID_DOCTOR,
    nombre: NombreTratamiento.crear(sobrescribir.nombre ?? 'Obturacion simple'),
    precioBase: Dinero.desdeCadenaDecimal(sobrescribir.precio ?? '150.00'),
    duracion: DuracionTratamiento.crear(sobrescribir.minutos ?? 45),
    activo: sobrescribir.activo ?? true,
  });

describe('NombreTratamiento', () => {
  describe('normalizacion — es la mitad de @@unique([doctorId, nombre])', () => {
    it('recorta los espacios de los extremos', () => {
      expect(NombreTratamiento.crear('  Endodoncia  ').valor).toBe('Endodoncia');
    });

    it('colapsa los espacios internos repetidos a uno solo', () => {
      expect(NombreTratamiento.crear('Endodoncia   unirradicular').valor).toBe(
        'Endodoncia unirradicular',
      );
    });

    it('trata tabuladores y saltos de linea como espacios', () => {
      // Llegan de un copiar-pegar desde una hoja de calculo y producirian filas
      // duplicadas visualmente identicas.
      expect(NombreTratamiento.crear('Corona\tde\nporcelana').valor).toBe(
        'Corona de porcelana',
      );
    });

    it('dos escrituras que solo difieren en espaciado producen el MISMO nombre', () => {
      // Es la propiedad que hace que la clave unica signifique algo: sin ella,
      // 'Profilaxis' y 'Profilaxis ' serian dos entradas distintas del catalogo.
      const a = NombreTratamiento.crear('Profilaxis dental');
      const b = NombreTratamiento.crear('  Profilaxis   dental ');

      expect(a.equals(b)).toBe(true);
    });

    it('NO normaliza mayusculas: es una limitacion conocida de la columna VARCHAR', () => {
      // Documentada en el value object. Cerrarla exige migrar la columna a
      // CITEXT; el test existe para que el dia que se migre, falle y se revise.
      const a = NombreTratamiento.crear('Endodoncia');
      const b = NombreTratamiento.crear('endodoncia');

      expect(a.equals(b)).toBe(false);
    });
  });

  describe('limites', () => {
    it('rechaza un nombre vacio o solo de espacios', () => {
      expect(() => NombreTratamiento.crear('   ')).toThrow(
        NombreDeTratamientoInvalidoError,
      );
    });

    it('rechaza un nombre que se queda corto DESPUES de normalizar', () => {
      // '  a  ' mide 5 caracteres en crudo y 1 ya normalizado. La regla se
      // aplica sobre el valor que de verdad se va a guardar.
      expect(() => NombreTratamiento.crear('  a  ')).toThrow(
        NombreDeTratamientoInvalidoError,
      );
    });

    it('acepta exactamente la longitud maxima', () => {
      const justo = 'x'.repeat(NombreTratamiento.LONGITUD_MAXIMA);

      expect(NombreTratamiento.crear(justo).valor).toHaveLength(
        NombreTratamiento.LONGITUD_MAXIMA,
      );
    });

    it('rechaza un caracter por encima del maximo de la columna', () => {
      const pasado = 'x'.repeat(NombreTratamiento.LONGITUD_MAXIMA + 1);

      expect(() => NombreTratamiento.crear(pasado)).toThrow(
        NombreDeTratamientoInvalidoError,
      );
    });
  });

  describe('desdePersistencia — la lectura no revalida', () => {
    it('acepta una fila escrita bajo reglas anteriores mas laxas', () => {
      // Si validara, endurecer una regla dejaria ilegible el catalogo historico
      // y, con el, las citas y presupuestos que lo referencian.
      const largo = 'x'.repeat(NombreTratamiento.LONGITUD_MAXIMA + 50);

      expect(NombreTratamiento.desdePersistencia(largo).valor).toBe(largo);
    });
  });
});

describe('DuracionTratamiento', () => {
  it('acepta una duracion clinica normal', () => {
    expect(DuracionTratamiento.crear(45).minutos).toBe(45);
  });

  it('rechaza el cero, que produciria un rango de agenda vacio', () => {
    // Un tstzrange vacio NO SOLAPA CON NADA: el EXCLUDE de Postgres dejaria
    // pasar dos citas a la misma hora sin protestar. La defensa empieza aqui.
    expect(() => DuracionTratamiento.crear(0)).toThrow(
      DuracionDeTratamientoInvalidaError,
    );
  });

  it('rechaza una duracion negativa, que invertiria el rango', () => {
    expect(() => DuracionTratamiento.crear(-30)).toThrow(
      DuracionDeTratamientoInvalidaError,
    );
  });

  it('rechaza un no-entero', () => {
    expect(() => DuracionTratamiento.crear(30.5)).toThrow(
      DuracionDeTratamientoInvalidaError,
    );
  });

  it('rechaza NaN e Infinity, que pasarian cualquier comparacion de rango', () => {
    expect(() => DuracionTratamiento.crear(Number.NaN)).toThrow(
      DuracionDeTratamientoInvalidaError,
    );
    expect(() => DuracionTratamiento.crear(Number.POSITIVE_INFINITY)).toThrow(
      DuracionDeTratamientoInvalidaError,
    );
  });

  it('acepta exactamente el maximo de una jornada', () => {
    expect(
      DuracionTratamiento.crear(DuracionTratamiento.MAXIMO_MINUTOS).minutos,
    ).toBe(DuracionTratamiento.MAXIMO_MINUTOS);
  });

  it('rechaza una duracion que bloquearia la agenda mas de una jornada', () => {
    expect(() =>
      DuracionTratamiento.crear(DuracionTratamiento.MAXIMO_MINUTOS + 1),
    ).toThrow(DuracionDeTratamientoInvalidaError);
  });

  it('rechaza el techo del SMALLINT: la columna lo admite, el negocio no', () => {
    // 32767 minutos son 23 dias de agenda bloqueada por un dedazo.
    expect(() => DuracionTratamiento.crear(32_767)).toThrow(
      DuracionDeTratamientoInvalidaError,
    );
  });
});

describe('TipoTratamiento', () => {
  describe('creacion', () => {
    it('exige que el identificador del tratamiento sea un UUID', () => {
      expect(() =>
        TipoTratamiento.crear({
          id: 'no-es-uuid',
          doctorId: UUID_DOCTOR,
          nombre: NombreTratamiento.crear('Profilaxis'),
          precioBase: Dinero.desdeCadenaDecimal('200.00'),
          duracion: DuracionTratamiento.crear(30),
          activo: true,
        }),
      ).toThrow(ValorInvalidoError);
    });

    it('exige que el doctor sea un UUID', () => {
      expect(() =>
        TipoTratamiento.crear({
          id: UUID_A,
          doctorId: 'no-es-uuid',
          nombre: NombreTratamiento.crear('Profilaxis'),
          precioBase: Dinero.desdeCadenaDecimal('200.00'),
          duracion: DuracionTratamiento.crear(30),
          activo: true,
        }),
      ).toThrow(ValorInvalidoError);
    });
  });

  describe('aislamiento entre catalogos', () => {
    it('reconoce al doctor dueño', () => {
      expect(unTipo().esDelDoctor(UUID_DOCTOR)).toBe(true);
    });

    it('no reconoce a un colega', () => {
      // Es la comprobacion que impide que un odontologo cambie el precio de otro.
      expect(unTipo().esDelDoctor(UUID_OTRO_DOCTOR)).toBe(false);
    });
  });

  describe('baja logica — sustituye al borrado', () => {
    it('desactivar devuelve una instancia NUEVA con activo en false', () => {
      const original = unTipo({ activo: true });
      const retirado = original.desactivar();

      expect(retirado).not.toBe(original);
      expect(retirado.activo).toBe(false);
      // La entidad es inmutable: el original no se toca.
      expect(original.activo).toBe(true);
    });

    it('conserva intactos nombre, precio, duracion y dueño al desactivar', () => {
      // Retirar un tratamiento no puede alterar lo que decia: los presupuestos
      // historicos que lo referencian siguen teniendo que poder explicarse.
      const retirado = unTipo({ nombre: 'Endodoncia', precio: '750.00' })
        .desactivar();

      expect(retirado.nombre.valor).toBe('Endodoncia');
      expect(retirado.precioBase.aCadenaDecimal()).toBe('750.00');
      expect(retirado.duracion.minutos).toBe(45);
      expect(retirado.doctorId).toBe(UUID_DOCTOR);
    });

    it('activar es el inverso exacto de desactivar', () => {
      const original = unTipo({ activo: true });

      expect(original.desactivar().activar().activo).toBe(true);
    });

    it('desactivar lo ya inactivo es idempotente: devuelve LA MISMA instancia', () => {
      // El caso de uso compara identidad para saltarse un UPDATE sin efecto.
      const inactivo = unTipo({ activo: false });

      expect(inactivo.desactivar()).toBe(inactivo);
    });
  });

  describe('actualizacion', () => {
    it('cambia solo el campo indicado y deja el resto como estaba', () => {
      const actualizado = unTipo().actualizar({
        precioBase: Dinero.desdeCadenaDecimal('175.50'),
      });

      expect(actualizado.precioBase.aCadenaDecimal()).toBe('175.50');
      expect(actualizado.nombre.valor).toBe('Obturacion simple');
      expect(actualizado.duracion.minutos).toBe(45);
      expect(actualizado.activo).toBe(true);
    });

    it('permite cambiar varios campos a la vez', () => {
      const actualizado = unTipo().actualizar({
        nombre: NombreTratamiento.crear('Obturacion compuesta'),
        duracion: DuracionTratamiento.crear(60),
        activo: false,
      });

      expect(actualizado.nombre.valor).toBe('Obturacion compuesta');
      expect(actualizado.duracion.minutos).toBe(60);
      expect(actualizado.activo).toBe(false);
    });

    it('NUNCA cambia el dueño: doctorId no es actualizable', () => {
      // La firma de CambiosDeTipoTratamiento no lo admite, asi que esto lo
      // vigila el compilador; el test fija la garantia en tiempo de ejecucion
      // por si alguien relajara el tipo.
      const actualizado = unTipo().actualizar({
        nombre: NombreTratamiento.crear('Otro nombre'),
      });

      expect(actualizado.doctorId).toBe(UUID_DOCTOR);
    });

    it('rechaza una actualizacion sin ningun campo', () => {
      // Un PATCH vacio casi siempre significa que el cliente creia mandar algo.
      expect(() => unTipo().actualizar({})).toThrow(ActualizacionVaciaError);
    });

    it('devuelve la MISMA instancia si los valores enviados no cambian nada', () => {
      const original = unTipo({ precio: '150.00' });
      const resultado = original.actualizar({
        precioBase: Dinero.desdeCadenaDecimal('150.00'),
      });

      // Se distingue del caso vacio a proposito: "me mandaste lo que ya habia"
      // es valido y no debe producir un UPDATE, que ademas podria chocar con la
      // clave unica al reescribir el mismo nombre.
      expect(resultado).toBe(original);
    });

    it('compara el nombre ya normalizado para decidir si hubo cambio', () => {
      const original = unTipo({ nombre: 'Profilaxis dental' });
      const resultado = original.actualizar({
        nombre: NombreTratamiento.crear('  Profilaxis   dental  '),
      });

      expect(resultado).toBe(original);
    });
  });

  describe('precio', () => {
    it('conserva importes exactos al centavo', () => {
      // El precio base se copia despues en las lineas de un presupuesto, donde
      // la suma tiene que cuadrar. Ningun flotante toca este camino.
      expect(unTipo({ precio: '0.01' }).precioBase.aCadenaDecimal()).toBe('0.01');
      expect(unTipo({ precio: '19.99' }).precioBase.aCadenaDecimal()).toBe(
        '19.99',
      );
      expect(unTipo({ precio: '150.5' }).precioBase.aCadenaDecimal()).toBe(
        '150.50',
      );
    });

    it('admite precio cero: una primera consulta gratuita es un tratamiento real', () => {
      expect(unTipo({ precio: '0' }).precioBase.esCero()).toBe(true);
    });
  });
});
