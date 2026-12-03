import { TipoMovimientoFinanciero as TipoPrisma } from '@prisma/client';

import {
  ReferenciaAOrigen,
  referenciaExigidaPor,
  SignoExigido,
  signoExigidoPor,
  TipoMovimientoFinanciero,
  TIPOS_DE_REGISTRO_DIRECTO,
} from './value-objects/tipo-movimiento.vo';

/**
 * Test de arquitectura: sincronia entre el enum del dominio y el de Prisma.
 *
 * Mismo motivo y mismo alcance que rol-usuario.spec.ts. La divergencia que
 * atrapa aqui es peor que en los otros enums del sistema: anadir un tipo de
 * movimiento al schema y olvidarlo en el dominio deja `signoExigidoPor` y
 * `referenciaExigidaPor` devolviendo `undefined`, y un `undefined` en esas dos
 * funciones significa que `exigirCoherencia` NO valida nada para ese tipo. El
 * asiento se escribe sin comprobar signo ni referencia, y como el ledger es
 * inmutable, esa fila ya no se puede retirar.
 */
describe('Sincronia del enum TipoMovimientoFinanciero entre dominio y Prisma', () => {
  const clavesDominio = Object.keys(TipoMovimientoFinanciero).sort();
  const clavesPrisma = Object.keys(TipoPrisma).sort();

  it('ambos enums declaran al menos un tipo', () => {
    expect(clavesDominio.length).toBeGreaterThan(0);
    expect(clavesPrisma.length).toBeGreaterThan(0);
  });

  it('declaran exactamente las mismas claves', () => {
    expect(clavesDominio).toEqual(clavesPrisma);
  });

  it('declaran exactamente los mismos valores', () => {
    expect(Object.values(TipoMovimientoFinanciero).sort()).toEqual(
      Object.values(TipoPrisma).sort(),
    );
  });

  it('en el dominio cada clave coincide con su valor', () => {
    for (const [clave, valor] of Object.entries(TipoMovimientoFinanciero)) {
      expect(valor).toBe(clave);
    }
  });
});

/**
 * Las dos tablas de reglas son exhaustivas.
 *
 * `Record<TipoMovimientoFinanciero, ...>` ya obliga al compilador a cubrir todos
 * los casos, asi que estos tests no anaden nada mientras las tablas se escriban
 * a mano. Existen por el caso en que alguien las convierta en un objeto
 * construido dinamicamente o les ponga un tipo mas laxo: entonces el compilador
 * deja de vigilar y esto sigue vigilando.
 */
describe('Cobertura de las tablas de reglas', () => {
  const todos = Object.values(TipoMovimientoFinanciero);

  it.each(todos)('%s tiene un signo exigido declarado', (tipo) => {
    expect(Object.values(SignoExigido)).toContain(signoExigidoPor(tipo));
  });

  it.each(todos)('%s tiene una regla de referencia declarada', (tipo) => {
    expect(Object.values(ReferenciaAOrigen)).toContain(
      referenciaExigidaPor(tipo),
    );
  });
});

/**
 * La convencion de signos, fijada explicitamente.
 *
 * Estos cuatro tests son la traduccion ejecutable de la decision de negocio: el
 * saldo es lo que el paciente debe. Si alguien invirtiera la convencion —que es
 * una decision legitima, la contraria es igual de coherente— tendria que pasar
 * por aqui, y eso es exactamente lo que se busca: que invertir el significado
 * del dinero no pueda hacerse sin darse cuenta.
 */
describe('Convencion de signos: el saldo es lo que el paciente debe', () => {
  it('un CARGO aumenta la deuda, luego es positivo', () => {
    expect(signoExigidoPor(TipoMovimientoFinanciero.CARGO)).toBe(
      SignoExigido.POSITIVO,
    );
  });

  it('un PAGO reduce la deuda, luego es negativo', () => {
    expect(signoExigidoPor(TipoMovimientoFinanciero.PAGO)).toBe(
      SignoExigido.NEGATIVO,
    );
  });

  it('un REEMBOLSO deshace un pago, luego vuelve a subir la deuda', () => {
    expect(signoExigidoPor(TipoMovimientoFinanciero.REEMBOLSO)).toBe(
      SignoExigido.POSITIVO,
    );
  });

  /**
   * Es el unico tipo sin signo fijo, y sin eso el modulo no funciona: si un
   * AJUSTE solo pudiera corregir en una direccion, rectificar en la otra
   * exigiria un UPDATE, que es justo lo que los triggers prohiben.
   */
  it('un AJUSTE corrige en cualquier direccion', () => {
    expect(signoExigidoPor(TipoMovimientoFinanciero.AJUSTE)).toBe(
      SignoExigido.CUALQUIERA,
    );
  });
});

describe('Regla de referencia al asiento de origen', () => {
  it('AJUSTE la exige, reflejando chk_ajuste_referencia_origen', () => {
    expect(referenciaExigidaPor(TipoMovimientoFinanciero.AJUSTE)).toBe(
      ReferenciaAOrigen.OBLIGATORIA,
    );
  });

  it('REEMBOLSO la admite pero no la exige', () => {
    expect(referenciaExigidaPor(TipoMovimientoFinanciero.REEMBOLSO)).toBe(
      ReferenciaAOrigen.OPCIONAL,
    );
  });

  it.each([TipoMovimientoFinanciero.CARGO, TipoMovimientoFinanciero.PAGO])(
    '%s la tiene prohibida: es un asiento de origen',
    (tipo) => {
      expect(referenciaExigidaPor(tipo)).toBe(ReferenciaAOrigen.PROHIBIDA);
    },
  );
});

describe('Tipos admitidos por el endpoint de registro directo', () => {
  it('excluye AJUSTE, que tiene caso de uso propio', () => {
    expect(TIPOS_DE_REGISTRO_DIRECTO).not.toContain(
      TipoMovimientoFinanciero.AJUSTE,
    );
  });

  it('cubre todos los demas tipos', () => {
    const esperados = Object.values(TipoMovimientoFinanciero)
      .filter((tipo) => tipo !== TipoMovimientoFinanciero.AJUSTE)
      .sort();

    expect([...TIPOS_DE_REGISTRO_DIRECTO].sort()).toEqual(esperados);
  });
});
