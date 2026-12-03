import { EstadoCita as EstadoCitaPrisma } from '@prisma/client';

import { EstadoCita, esTransicionValida, ocupaAgenda } from './value-objects/estado-cita.vo';

/**
 * Sincronia del enum EstadoCita entre dominio y Prisma, mas las reglas de la
 * maquina de estados.
 *
 * El primer bloque es hermano de rol-usuario.spec.ts y existe por el mismo
 * motivo: el dominio declara su propio enum para no depender de un tipo
 * generado por el ORM, y el precio de esa independencia es que hay dos
 * definiciones del mismo concepto sin nada que obligue a que coincidan.
 *
 * Que divergencia atrapa: anadir un estado al schema.prisma y olvidarlo en el
 * dominio compila sin una queja. El fallo aparece despues, en
 * PrismaCitaRepository.aDominio(), donde `EstadoCita[fila.estado]` devuelve
 * undefined para el estado nuevo: la cita se construye con un estado
 * indefinido y la maquina de transiciones empieza a decidir sobre la nada.
 */
describe('Sincronia del enum EstadoCita entre dominio y Prisma', () => {
  const clavesDominio = Object.keys(EstadoCita).sort();
  const clavesPrisma = Object.keys(EstadoCitaPrisma).sort();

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
    expect(Object.values(EstadoCita).sort()).toEqual(
      Object.values(EstadoCitaPrisma).sort(),
    );
  });

  it('en el dominio cada clave coincide con su valor', () => {
    // De esto depende el mapeo `EstadoCita[fila.estado]` del repositorio.
    for (const [clave, valor] of Object.entries(EstadoCita)) {
      expect(valor).toBe(clave);
    }
  });
});

describe('Maquina de estados de la cita', () => {
  it('permite el recorrido clinico completo', () => {
    expect(esTransicionValida(EstadoCita.AGENDADA, EstadoCita.CONFIRMADA)).toBe(true);
    expect(esTransicionValida(EstadoCita.CONFIRMADA, EstadoCita.CHECKIN)).toBe(true);
    expect(esTransicionValida(EstadoCita.CHECKIN, EstadoCita.EN_ATENCION)).toBe(true);
    expect(esTransicionValida(EstadoCita.EN_ATENCION, EstadoCita.COMPLETADA)).toBe(true);
  });

  it('prohibe saltar de AGENDADA a COMPLETADA', () => {
    // No es un descuido de interfaz: registraria como atendido a un paciente
    // que nunca llego, y de esa fila cuelgan la ficha clinica y el cobro.
    expect(esTransicionValida(EstadoCita.AGENDADA, EstadoCita.COMPLETADA)).toBe(false);
  });

  it('no admite marcar NO_ASISTIO a quien ya hizo checkin', () => {
    // El paciente esta fisicamente en la clinica: seria falsear el registro.
    expect(esTransicionValida(EstadoCita.CHECKIN, EstadoCita.NO_ASISTIO)).toBe(false);
  });

  it('no deja cancelar una atencion ya empezada', () => {
    expect(esTransicionValida(EstadoCita.EN_ATENCION, EstadoCita.CANCELADA)).toBe(false);
  });

  it('los tres estados finales no admiten ninguna salida', () => {
    const finales = [
      EstadoCita.COMPLETADA,
      EstadoCita.CANCELADA,
      EstadoCita.NO_ASISTIO,
    ];

    for (const final of finales) {
      for (const destino of Object.values(EstadoCita)) {
        expect(esTransicionValida(final, destino)).toBe(false);
      }
    }
  });

  it('solo CANCELADA y EXPIRADA liberan la franja del doctor', () => {
    // Refleja el predicado del EXCLUDE parcial, que desde la migracion
    // 20261005120100_agenda_reservas es:
    //
    //     WHERE (estado <> 'CANCELADA' AND estado <> 'EXPIRADA')
    //
    // Una cita COMPLETADA o NO_ASISTIO consumio igualmente la agenda, y una
    // RESERVADA la esta reteniendo mientras se verifica el pago.
    //
    // ESTA PRUEBA ES LA RED DE SEGURIDAD DE LA PARIDAD CON EL MOTOR. Si el
    // dominio exceptuara un estado que la base sigue bloqueando, el sistema
    // ofertaria huecos que luego rechaza al reservarlos. Si exceptuara uno
    // menos, la franja de cada reserva vencida quedaria retirada de la oferta
    // para siempre y la agenda se estrecharia sola, sin error visible.
    const liberan: readonly EstadoCita[] = [
      EstadoCita.CANCELADA,
      EstadoCita.EXPIRADA,
    ];

    for (const estado of liberan) {
      expect(ocupaAgenda(estado)).toBe(false);
    }

    for (const estado of Object.values(EstadoCita)) {
      if (!liberan.includes(estado)) {
        expect(ocupaAgenda(estado)).toBe(true);
      }
    }
  });
});
