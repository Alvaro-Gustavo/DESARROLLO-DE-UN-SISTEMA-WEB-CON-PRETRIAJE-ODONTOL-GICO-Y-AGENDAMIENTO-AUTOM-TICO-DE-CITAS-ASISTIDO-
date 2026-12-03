import {
  Confianza,
  NivelRiesgo,
  calcularRiesgoInasistencia,
  type CitaHistorica,
} from './riesgo-inasistencia';
import { EstadoCita } from './value-objects/estado-cita.vo';

/**
 * El valor de un modelo de reglas es que se puede examinar caso por caso.
 * Estas pruebas fijan los comportamientos que serian faciles de romper al
 * ajustar pesos, y sobre todo los que distinguen un score honesto de uno que
 * solo parece preciso.
 */

const BASE = new Date('2026-06-01T10:00:00.000Z');

function cita(
  estado: EstadoCita,
  diasDesdeBase = 0,
  diasDeAntelacion = 2,
): CitaHistorica {
  const inicio = new Date(BASE.getTime() + diasDesdeBase * 86_400_000);
  return {
    estado,
    fechaHoraInicio: inicio,
    creadoEn: new Date(inicio.getTime() - diasDeAntelacion * 86_400_000),
  };
}

describe('calcularRiesgoInasistencia', () => {
  describe('honestidad sobre la muestra', () => {
    it('sin historial declara confianza INSUFICIENTE en vez de inventar un score', () => {
      const r = calcularRiesgoInasistencia([]);

      expect(r.confianza).toBe(Confianza.INSUFICIENTE);
      expect(r.citasEvaluadas).toBe(0);
      // Tasa neutra por el suavizado: 1/2. No es una prediccion, es la ausencia
      // de informacion expresada como tal.
      expect(r.score).toBe(0.5);
    });

    it('un paciente nuevo es DESCONOCIDO, ni ALTO ni BAJO', () => {
      /*
        Regresion de un defecto real detectado al ejecutarlo contra la base:
        la tasa neutra 0.5 cae justo en el umbral de ALTO, asi que un paciente
        recien registrado salia marcado como alto riesgo. Forzarlo a BAJO seria
        el error simetrico: recepcion se confiaria sin ningun motivo.
      */
      const r = calcularRiesgoInasistencia([]);

      expect(r.nivel).toBe(NivelRiesgo.DESCONOCIDO);
      expect(r.nivel).not.toBe(NivelRiesgo.ALTO);
      expect(r.nivel).not.toBe(NivelRiesgo.BAJO);
    });

    it('solo con citas canceladas tampoco se clasifica', () => {
      // Ninguna llego a su hora: no hay evidencia de asistencia en ningun sentido.
      const r = calcularRiesgoInasistencia([
        cita(EstadoCita.CANCELADA, -1),
        cita(EstadoCita.CANCELADA, -2),
      ]);

      expect(r.nivel).toBe(NivelRiesgo.DESCONOCIDO);
    });

    it('una sola ausencia NO produce certeza absoluta', () => {
      const r = calcularRiesgoInasistencia([cita(EstadoCita.NO_ASISTIO)]);

      // Sin suavizado seria 1.0: "este paciente nunca viene", a partir de un
      // dato. Con Laplace queda en 0.67 + recencia.
      expect(r.score).toBeLessThan(1);
      expect(r.confianza).toBe(Confianza.BAJA);
    });

    it('una sola asistencia tampoco produce un cero absoluto', () => {
      const r = calcularRiesgoInasistencia([cita(EstadoCita.COMPLETADA)]);

      expect(r.score).toBeGreaterThan(0);
      expect(r.score).toBeLessThan(0.5);
    });

    it('la confianza sube con el tamaño de la muestra, no con el score', () => {
      const diez = Array.from({ length: 10 }, (_, i) =>
        cita(EstadoCita.COMPLETADA, -i),
      );

      const r = calcularRiesgoInasistencia(diez);

      expect(r.confianza).toBe(Confianza.ALTA);
      expect(r.nivel).toBe(NivelRiesgo.BAJO);
    });
  });

  describe('que cuenta como inasistencia', () => {
    it('CANCELADA no entra en el cociente: cancelar es avisar', () => {
      const soloCanceladas = calcularRiesgoInasistencia([
        cita(EstadoCita.CANCELADA, -1),
        cita(EstadoCita.CANCELADA, -2),
      ]);

      // Ninguna llego a su hora, asi que no hay nada que medir sobre asistencia.
      expect(soloCanceladas.citasEvaluadas).toBe(0);
      expect(soloCanceladas.confianza).toBe(Confianza.INSUFICIENTE);
    });

    it('un paciente que cancela siempre no se considera ausente', () => {
      const cancelador = calcularRiesgoInasistencia([
        cita(EstadoCita.COMPLETADA, -1),
        cita(EstadoCita.COMPLETADA, -2),
        cita(EstadoCita.CANCELADA, -3),
        cita(EstadoCita.CANCELADA, -4),
      ]);
      const ausente = calcularRiesgoInasistencia([
        cita(EstadoCita.COMPLETADA, -1),
        cita(EstadoCita.COMPLETADA, -2),
        cita(EstadoCita.NO_ASISTIO, -3),
        cita(EstadoCita.NO_ASISTIO, -4),
      ]);

      // Penalizar igual a ambos castigaria al paciente considerado.
      expect(cancelador.score).toBeLessThan(ausente.score);
    });

    it('ignora las citas sin desenlace todavia', () => {
      const r = calcularRiesgoInasistencia([
        cita(EstadoCita.AGENDADA, 5),
        cita(EstadoCita.CONFIRMADA, 6),
        cita(EstadoCita.CHECKIN, 7),
        cita(EstadoCita.EN_ATENCION, 8),
      ]);

      expect(r.citasEvaluadas).toBe(0);
    });
  });

  describe('recencia', () => {
    it('pesa mas fallar ahora que haber fallado hace tiempo', () => {
      const cumplidas = Array.from({ length: 6 }, (_, i) =>
        cita(EstadoCita.COMPLETADA, -(i + 1)),
      );

      const falloAntiguo = calcularRiesgoInasistencia([
        ...cumplidas,
        cita(EstadoCita.NO_ASISTIO, -30),
      ]);
      const falloReciente = calcularRiesgoInasistencia([
        ...cumplidas,
        cita(EstadoCita.NO_ASISTIO, 0),
      ]);

      // Misma tasa global, distinto momento. La tasa sola los igualaria.
      expect(falloReciente.score).toBeGreaterThan(falloAntiguo.score);
      expect(falloReciente.factores.map((f) => f.codigo)).toContain(
        'AUSENCIAS_RECIENTES',
      );
    });
  });

  describe('antelacion de la reserva', () => {
    it('penaliza reservar con mucha antelacion', () => {
      const cerca = calcularRiesgoInasistencia([
        cita(EstadoCita.COMPLETADA, -1, 2),
        cita(EstadoCita.COMPLETADA, -2, 3),
      ]);
      const lejos = calcularRiesgoInasistencia([
        cita(EstadoCita.COMPLETADA, -1, 40),
        cita(EstadoCita.COMPLETADA, -2, 45),
      ]);

      expect(lejos.score).toBeGreaterThan(cerca.score);
      expect(lejos.factores.map((f) => f.codigo)).toContain(
        'RESERVA_CON_MUCHA_ANTELACION',
      );
    });
  });

  describe('contrato del resultado', () => {
    it('el score nunca sale de [0, 1] aunque se acumulen factores', () => {
      const peorCaso = [
        ...Array.from({ length: 8 }, (_, i) =>
          cita(EstadoCita.NO_ASISTIO, -i, 60),
        ),
        cita(EstadoCita.CANCELADA, -20),
        cita(EstadoCita.CANCELADA, -21),
      ];

      const r = calcularRiesgoInasistencia(peorCaso);

      expect(r.score).toBeLessThanOrEqual(1);
      expect(r.score).toBeGreaterThanOrEqual(0);
      expect(r.nivel).toBe(NivelRiesgo.ALTO);
    });

    it('siempre explica el score con al menos un factor', () => {
      // Un numero sin explicacion no es accionable por recepcion.
      expect(calcularRiesgoInasistencia([]).factores.length).toBeGreaterThan(0);
      expect(
        calcularRiesgoInasistencia([cita(EstadoCita.COMPLETADA)]).factores
          .length,
      ).toBeGreaterThan(0);
    });

    it('es determinista: la misma entrada da exactamente el mismo score', () => {
      const historial = [
        cita(EstadoCita.NO_ASISTIO, -1),
        cita(EstadoCita.COMPLETADA, -2),
      ];

      expect(calcularRiesgoInasistencia(historial)).toEqual(
        calcularRiesgoInasistencia(historial),
      );
    });
  });
});
