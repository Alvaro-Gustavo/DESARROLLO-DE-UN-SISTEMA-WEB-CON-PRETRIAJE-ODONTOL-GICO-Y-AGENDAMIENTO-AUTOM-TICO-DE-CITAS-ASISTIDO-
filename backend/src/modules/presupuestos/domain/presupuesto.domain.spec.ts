import { EstadoPresupuesto as EstadoPresupuestoPrisma } from '@prisma/client';

import { PresupuestoItem } from './entities/presupuesto-item.entity';
import { Presupuesto } from './entities/presupuesto.entity';
import {
  PresupuestoSinItemsError,
  PresupuestoVencidoError,
  TransicionDePresupuestoInvalidaError,
} from './errors/presupuestos.errors';
import { Dinero } from '../../../shared/domain/value-objects/dinero.vo';
import {
  EstadoPresupuesto,
  admiteEdicion,
  admiteVencimiento,
  esTerminal,
  esTransicionValida,
} from './value-objects/estado-presupuesto.vo';

const UUID_PRESUPUESTO = '11111111-1111-4111-8111-111111111111';
const UUID_PACIENTE = '22222222-2222-4222-8222-222222222222';
const UUID_DOCTOR = '33333333-3333-4333-8333-333333333333';
const UUID_TRATAMIENTO = '44444444-4444-4444-8444-444444444444';
const UUID_ITEM = '55555555-5555-4555-8555-555555555555';

const AHORA = new Date('2026-09-16T12:00:00.000Z');

const itemDe = (precio: string, cantidad: number): PresupuestoItem =>
  PresupuestoItem.reconstituir({
    id: UUID_ITEM,
    presupuestoId: UUID_PRESUPUESTO,
    tipoTratamientoId: UUID_TRATAMIENTO,
    cantidad,
    precioUnitario: Dinero.desdeCadenaDecimal(precio),
  });

const presupuestoDe = (
  estado: EstadoPresupuesto,
  fechaVencimiento: Date | null = null,
  items: PresupuestoItem[] = [itemDe('150.00', 1)],
): Presupuesto =>
  Presupuesto.reconstituir({
    id: UUID_PRESUPUESTO,
    pacienteId: UUID_PACIENTE,
    doctorId: UUID_DOCTOR,
    estado,
    fechaVencimiento,
    creadoEn: new Date('2026-09-01T00:00:00.000Z'),
    items,
  });

/**
 * Sincronia del enum EstadoPresupuesto entre dominio y Prisma.
 *
 * Hermano de rol-usuario.spec.ts, estado-cita.spec.ts y estado-pieza.spec.ts.
 * El dominio declara su propio enum para no depender del tipo generado por el
 * ORM, y el precio de esa independencia es que nada obliga a que coincidan.
 */
describe('Sincronia del enum EstadoPresupuesto entre dominio y Prisma', () => {
  const clavesDominio = Object.keys(EstadoPresupuesto).sort();
  const clavesPrisma = Object.keys(EstadoPresupuestoPrisma).sort();

  it('ambos enums declaran al menos un estado', () => {
    expect(clavesDominio.length).toBeGreaterThan(0);
    expect(clavesPrisma.length).toBeGreaterThan(0);
  });

  it('declaran exactamente las mismas claves', () => {
    expect(clavesDominio).toEqual(clavesPrisma);
  });

  it('en el dominio cada clave coincide con su valor', () => {
    for (const [clave, valor] of Object.entries(EstadoPresupuesto)) {
      expect(valor).toBe(clave);
    }
  });
});

describe('Maquina de estados del presupuesto', () => {
  it('permite el recorrido comercial completo', () => {
    expect(
      esTransicionValida(EstadoPresupuesto.BORRADOR, EstadoPresupuesto.ENVIADO),
    ).toBe(true);
    expect(
      esTransicionValida(EstadoPresupuesto.ENVIADO, EstadoPresupuesto.ACEPTADO),
    ).toBe(true);
    expect(
      esTransicionValida(EstadoPresupuesto.ENVIADO, EstadoPresupuesto.RECHAZADO),
    ).toBe(true);
  });

  it('prohibe aceptar un borrador: no se acepta lo que no se ha ofrecido', () => {
    expect(
      esTransicionValida(EstadoPresupuesto.BORRADOR, EstadoPresupuesto.ACEPTADO),
    ).toBe(false);
  });

  it('los estados resueltos no admiten salida', () => {
    for (const final of [
      EstadoPresupuesto.ACEPTADO,
      EstadoPresupuesto.RECHAZADO,
      EstadoPresupuesto.VENCIDO,
    ]) {
      for (const destino of Object.values(EstadoPresupuesto)) {
        expect(esTransicionValida(final, destino)).toBe(false);
      }
      expect(esTerminal(final)).toBe(true);
    }
  });

  it('VENCIDO no es destino de ninguna transicion: se deriva, no se escribe', () => {
    for (const origen of Object.values(EstadoPresupuesto)) {
      expect(esTransicionValida(origen, EstadoPresupuesto.VENCIDO)).toBe(false);
    }
  });

  it('solo ENVIADO admite vencimiento', () => {
    expect(admiteVencimiento(EstadoPresupuesto.ENVIADO)).toBe(true);
    for (const otro of [
      EstadoPresupuesto.BORRADOR,
      EstadoPresupuesto.ACEPTADO,
      EstadoPresupuesto.RECHAZADO,
      EstadoPresupuesto.VENCIDO,
    ]) {
      expect(admiteVencimiento(otro)).toBe(false);
    }
  });

  it('solo BORRADOR admite edicion', () => {
    expect(admiteEdicion(EstadoPresupuesto.BORRADOR)).toBe(true);
    expect(admiteEdicion(EstadoPresupuesto.ENVIADO)).toBe(false);
  });
});

describe('Calculo del total', () => {
  it('suma los subtotales de todas las lineas', () => {
    const presupuesto = presupuestoDe(EstadoPresupuesto.BORRADOR, null, [
      itemDe('150.00', 2), // 300.00
      itemDe('75.50', 1), //  75.50
      itemDe('19.99', 3), //  59.97
    ]);

    expect(presupuesto.total().aCadenaDecimal()).toBe('435.47');
  });

  it('el subtotal de una linea es precio por cantidad', () => {
    expect(itemDe('19.99', 3).subtotal().aCadenaDecimal()).toBe('59.97');
  });

  it('un presupuesto no puede quedarse sin lineas', () => {
    // Si pudiera, alguien enviaria al paciente una oferta de importe cero.
    expect(() => Presupuesto.exigirItems([])).toThrow(PresupuestoSinItemsError);
  });
});

describe('Vencimiento derivado', () => {
  it('un ENVIADO con fecha futura no esta vencido', () => {
    const futuro = new Date('2026-10-16T12:00:00.000Z');
    const p = presupuestoDe(EstadoPresupuesto.ENVIADO, futuro);

    expect(p.estaVencido(AHORA)).toBe(false);
    expect(p.estadoVigente(AHORA)).toBe(EstadoPresupuesto.ENVIADO);
  });

  it('un ENVIADO con fecha pasada esta vencido, aunque la columna diga ENVIADO', () => {
    const pasado = new Date('2026-09-01T12:00:00.000Z');
    const p = presupuestoDe(EstadoPresupuesto.ENVIADO, pasado);

    expect(p.estaVencido(AHORA)).toBe(true);
    // La distincion central del modulo: el estado ALMACENADO no cambia.
    expect(p.estado).toBe(EstadoPresupuesto.ENVIADO);
    expect(p.estadoVigente(AHORA)).toBe(EstadoPresupuesto.VENCIDO);
  });

  it('el instante exacto del vencimiento ya cuenta como vencido', () => {
    const p = presupuestoDe(EstadoPresupuesto.ENVIADO, AHORA);
    expect(p.estaVencido(AHORA)).toBe(true);
  });

  it('un BORRADOR nunca vence: no se ha ofrecido a nadie', () => {
    const pasado = new Date('2026-09-01T12:00:00.000Z');
    expect(presupuestoDe(EstadoPresupuesto.BORRADOR, pasado).estaVencido(AHORA)).toBe(
      false,
    );
  });

  it('un ACEPTADO no vence hacia atras', () => {
    const pasado = new Date('2026-09-01T12:00:00.000Z');
    const p = presupuestoDe(EstadoPresupuesto.ACEPTADO, pasado);

    expect(p.estaVencido(AHORA)).toBe(false);
    expect(p.estadoVigente(AHORA)).toBe(EstadoPresupuesto.ACEPTADO);
  });

  it('sin fecha de vencimiento no hay vencimiento posible', () => {
    expect(presupuestoDe(EstadoPresupuesto.ENVIADO, null).estaVencido(AHORA)).toBe(
      false,
    );
  });

  it('calcularVencimiento suma los dias de vigencia sin mutar la fecha recibida', () => {
    const original = new Date(AHORA.getTime());
    const vencimiento = Presupuesto.calcularVencimiento(AHORA);

    expect(AHORA.getTime()).toBe(original.getTime());
    expect(vencimiento.getTime()).toBeGreaterThan(AHORA.getTime());

    const dias =
      (vencimiento.getTime() - AHORA.getTime()) / (1000 * 60 * 60 * 24);
    expect(dias).toBe(Presupuesto.DIAS_DE_VIGENCIA);
  });
});

describe('Cambio de estado', () => {
  it('enviar fija la fecha de vencimiento', () => {
    const enviado = presupuestoDe(EstadoPresupuesto.BORRADOR).cambiarEstado(
      EstadoPresupuesto.ENVIADO,
      AHORA,
    );

    expect(enviado.estado).toBe(EstadoPresupuesto.ENVIADO);
    expect(enviado.fechaVencimiento).not.toBeNull();
    expect(enviado.fechaVencimiento!.getTime()).toBe(
      Presupuesto.calcularVencimiento(AHORA).getTime(),
    );
  });

  it('devuelve una instancia nueva sin mutar la original', () => {
    const borrador = presupuestoDe(EstadoPresupuesto.BORRADOR);
    const enviado = borrador.cambiarEstado(EstadoPresupuesto.ENVIADO, AHORA);

    expect(borrador.estado).toBe(EstadoPresupuesto.BORRADOR);
    expect(borrador.fechaVencimiento).toBeNull();
    expect(enviado).not.toBe(borrador);
  });

  it('reenviar el mismo estado es idempotente', () => {
    const p = presupuestoDe(EstadoPresupuesto.ENVIADO);
    expect(p.cambiarEstado(EstadoPresupuesto.ENVIADO, AHORA)).toBe(p);
  });

  it('rechaza una transicion ilegal', () => {
    expect(() =>
      presupuestoDe(EstadoPresupuesto.BORRADOR).cambiarEstado(
        EstadoPresupuesto.ACEPTADO,
        AHORA,
      ),
    ).toThrow(TransicionDePresupuestoInvalidaError);
  });

  it('NO permite aceptar un presupuesto vencido', () => {
    // Es la regla que hace que la fecha signifique algo. Sin ella, derivar
    // VENCIDO seria un adorno de la respuesta.
    const pasado = new Date('2026-09-01T12:00:00.000Z');

    expect(() =>
      presupuestoDe(EstadoPresupuesto.ENVIADO, pasado).cambiarEstado(
        EstadoPresupuesto.ACEPTADO,
        AHORA,
      ),
    ).toThrow(PresupuestoVencidoError);
  });

  it('SI permite rechazar un presupuesto vencido', () => {
    // Deliberado: dejar constancia de que el paciente declino es informacion
    // comercial util, y bloquearlo haria indistinguibles caducados y rechazados.
    const pasado = new Date('2026-09-01T12:00:00.000Z');
    const rechazado = presupuestoDe(
      EstadoPresupuesto.ENVIADO,
      pasado,
    ).cambiarEstado(EstadoPresupuesto.RECHAZADO, AHORA);

    expect(rechazado.estado).toBe(EstadoPresupuesto.RECHAZADO);
  });

  it('distingue el error de transicion ilegal del de vencimiento', () => {
    // El cliente necesita saber cual de los dos le pasa: en uno corrige la
    // peticion, en el otro pide un presupuesto nuevo.
    const pasado = new Date('2026-09-01T12:00:00.000Z');
    const vencido = presupuestoDe(EstadoPresupuesto.ENVIADO, pasado);
    const terminal = presupuestoDe(EstadoPresupuesto.ACEPTADO);

    expect(() =>
      vencido.cambiarEstado(EstadoPresupuesto.ACEPTADO, AHORA),
    ).toThrow(PresupuestoVencidoError);
    expect(() =>
      terminal.cambiarEstado(EstadoPresupuesto.RECHAZADO, AHORA),
    ).toThrow(TransicionDePresupuestoInvalidaError);
  });
});

describe('Validacion de la cantidad de una linea', () => {
  it('acepta los limites del SMALLINT', () => {
    expect(() => PresupuestoItem.exigirCantidadValida(1)).not.toThrow();
    expect(() =>
      PresupuestoItem.exigirCantidadValida(PresupuestoItem.CANTIDAD_MAXIMA),
    ).not.toThrow();
  });

  it('rechaza cero, negativos, fracciones y desbordamiento del SMALLINT', () => {
    for (const invalida of [0, -1, 1.5, PresupuestoItem.CANTIDAD_MAXIMA + 1]) {
      expect(() => PresupuestoItem.exigirCantidadValida(invalida)).toThrow();
    }
  });
});
