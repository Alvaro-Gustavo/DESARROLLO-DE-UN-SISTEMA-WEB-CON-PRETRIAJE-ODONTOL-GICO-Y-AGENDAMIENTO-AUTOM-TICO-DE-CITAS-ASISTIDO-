import { EstadoPiezaDental as EstadoPiezaPrisma } from '@prisma/client';

import {
  EstadoPieza,
  estaAusente,
  requiereTratamiento,
} from './value-objects/estado-pieza.vo';

/**
 * Sincronia del enum EstadoPieza entre dominio y Prisma.
 *
 * Hermano de rol-usuario.spec.ts y estado-cita.spec.ts, y existe por el mismo
 * motivo: el dominio declara su propio enum para no depender de un tipo generado
 * por el ORM, y el precio de esa independencia es que hay dos definiciones del
 * mismo concepto sin nada que obligue a que coincidan.
 *
 * Que divergencia atrapa: anadir un estado al schema.prisma y olvidarlo en el
 * dominio compila sin una queja. El fallo aparece despues, en
 * PrismaFichaClinicaRepository.aPiezaDominio(), donde `EstadoPieza[fila.estadoPieza]`
 * devuelve undefined para el estado nuevo. Y como el odontograma es append-only,
 * esa anotacion corrupta no se puede corregir borrandola.
 */
describe('Sincronia del enum EstadoPieza entre dominio y Prisma', () => {
  const clavesDominio = Object.keys(EstadoPieza).sort();
  const clavesPrisma = Object.keys(EstadoPiezaPrisma).sort();

  it('ambos enums declaran al menos un estado', () => {
    // Guarda contra un falso verde: si ambas colecciones quedaran vacias, las
    // comparaciones de abajo pasarian sin comparar nada.
    expect(clavesDominio.length).toBeGreaterThan(0);
    expect(clavesPrisma.length).toBeGreaterThan(0);
  });

  it('declaran exactamente las mismas claves', () => {
    expect(clavesDominio).toEqual(clavesPrisma);
  });

  it('declaran exactamente los mismos valores', () => {
    expect(Object.values(EstadoPieza).sort()).toEqual(
      Object.values(EstadoPiezaPrisma).sort(),
    );
  });

  it('en el dominio cada clave coincide con su valor', () => {
    // De esto depende el mapeo `EstadoPieza[fila.estadoPieza]` del repositorio.
    for (const [clave, valor] of Object.entries(EstadoPieza)) {
      expect(valor).toBe(clave);
    }
  });
});

describe('Clasificacion clinica de los estados', () => {
  it('solo AUSENTE describe una pieza que ya no esta en boca', () => {
    expect(estaAusente(EstadoPieza.AUSENTE)).toBe(true);

    for (const estado of Object.values(EstadoPieza)) {
      if (estado !== EstadoPieza.AUSENTE) {
        expect(estaAusente(estado)).toBe(false);
      }
    }
  });

  it('EXTRACCION_INDICADA no cuenta como ausente: la pieza sigue presente', () => {
    // Es una indicacion pendiente, no un hecho consumado. Confundirlas daria un
    // recuento de piezas en boca equivocado.
    expect(estaAusente(EstadoPieza.EXTRACCION_INDICADA)).toBe(false);
  });

  it('requieren tratamiento exactamente los hallazgos sin resolver', () => {
    expect(requiereTratamiento(EstadoPieza.CARIES)).toBe(true);
    expect(requiereTratamiento(EstadoPieza.EXTRACCION_INDICADA)).toBe(true);
  });

  it('los tratamientos ya ejecutados no requieren tratamiento', () => {
    expect(requiereTratamiento(EstadoPieza.OBTURADA)).toBe(false);
    expect(requiereTratamiento(EstadoPieza.CORONA)).toBe(false);
    expect(requiereTratamiento(EstadoPieza.ENDODONCIA)).toBe(false);
    expect(requiereTratamiento(EstadoPieza.SANA)).toBe(false);
  });
});
