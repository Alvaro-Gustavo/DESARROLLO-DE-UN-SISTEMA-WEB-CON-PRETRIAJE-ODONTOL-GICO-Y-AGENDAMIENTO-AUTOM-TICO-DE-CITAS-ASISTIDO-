import { ValorInvalidoError } from '../../../shared/domain/errors/domain.error';
import { CalculadoraDeRejilla } from '../../disponibilidad/domain/servicios/calculadora-de-rejilla';
import { EstadoCita, esTransicionValida } from './value-objects/estado-cita.vo';
import { RetencionDeReserva } from './value-objects/retencion-de-reserva.vo';

/*
  PRUEBAS DE LA RETENCION DE RESERVA (RN-05) Y DE SU FRONTERA CON RN-03.

  El valor de estas pruebas no esta en comprobar una resta de horas: esta en fijar
  los dos casos limite que convierten un descuido en una fila invalida o en un hueco
  bloqueado para siempre.
*/

const HORA = 3_600_000;

/** Un instante de referencia cualquiera, pero fijo. */
const AHORA = new Date('2027-03-15T13:00:00.000Z');

const dentroDe = (horas: number): Date =>
  new Date(AHORA.getTime() + horas * HORA);

describe('RetencionDeReserva — los dos plazos de RN-05', () => {
  /*
    GANA EL TOPE DE 24 H cuando la cita esta lejos.

    Sin este tope, una reserva para dentro de tres meses retendria la franja tres
    meses sin que nadie hubiera pagado nada.
  */
  it('para una cita lejana, vence a las 24 h', () => {
    const retencion = RetencionDeReserva.crear(AHORA, dentroDe(30 * 24));

    expect(retencion.vence.toISOString()).toBe('2027-03-16T13:00:00.000Z');
    expect(retencion.minutosRestantes(AHORA)).toBe(24 * 60);
  });

  /*
    GANA EL MARGEN DE 2 H cuando la cita esta cerca.

    Es el margen que recepcion necesita para verificar el pago por QR antes de que
    el paciente llegue. Una retencion que venciera al empezar la cita no dejaria
    tiempo de confirmarla.
  */
  it('para una cita dentro de 6 h, vence 2 h antes del inicio', () => {
    const inicio = dentroDe(6);
    const retencion = RetencionDeReserva.crear(AHORA, inicio);

    expect(retencion.vence.getTime()).toBe(inicio.getTime() - 2 * HORA);
    expect(retencion.minutosRestantes(AHORA)).toBe(4 * 60);
  });

  it('el punto de corte entre los dos plazos esta en las 26 h', () => {
    // A 26 h justas los dos plazos coinciden: ahora+24h == inicio-2h.
    const enElCorte = RetencionDeReserva.crear(AHORA, dentroDe(26));
    expect(enElCorte.vence.getTime()).toBe(AHORA.getTime() + 24 * HORA);

    // Un minuto mas lejos y manda el tope de 24 h.
    const masLejos = RetencionDeReserva.crear(
      AHORA,
      new Date(AHORA.getTime() + 26 * HORA + 60_000),
    );
    expect(masLejos.vence.getTime()).toBe(AHORA.getTime() + 24 * HORA);

    // Un minuto mas cerca y manda el margen.
    const masCerca = RetencionDeReserva.crear(
      AHORA,
      new Date(AHORA.getTime() + 26 * HORA - 60_000),
    );
    expect(masCerca.vence.getTime()).toBeLessThan(AHORA.getTime() + 24 * HORA);
  });

  it('nunca devuelve un plazo ya vencido', () => {
    for (const horas of [2.5, 3, 6, 12, 24, 26, 48, 24 * 90]) {
      const retencion = RetencionDeReserva.crear(AHORA, dentroDe(horas));

      expect(retencion.haVencido(AHORA)).toBe(false);
      expect(retencion.minutosRestantes(AHORA)).toBeGreaterThan(0);
    }
  });
});

describe('RetencionDeReserva — la frontera que impone RN-03', () => {
  /*
    EL CASO QUE JUSTIFICA QUE ESTE VO LANCE.

    Si aceptara una cita a menos de 2 h, el plazo saldria en el pasado: la reserva
    naceria ya vencida, el barrido la expiraria en su siguiente pasada y el paciente
    veria su hueco desaparecer sin haber hecho nada mal.
  */
  it('rechaza una cita que empieza en menos de 2 h', () => {
    expect(() => RetencionDeReserva.crear(AHORA, dentroDe(1.5))).toThrow(
      ValorInvalidoError,
    );
  });

  it('rechaza una cita que empieza a exactamente 2 h: no quedaria plazo', () => {
    expect(() => RetencionDeReserva.crear(AHORA, dentroDe(2))).toThrow(
      ValorInvalidoError,
    );
  });

  it('acepta una cita que empieza un minuto despues de las 2 h', () => {
    const retencion = RetencionDeReserva.crear(
      AHORA,
      new Date(AHORA.getTime() + 2 * HORA + 60_000),
    );

    expect(retencion.minutosRestantes(AHORA)).toBe(1);
  });

  it('rechaza una cita en el pasado', () => {
    expect(() => RetencionDeReserva.crear(AHORA, dentroDe(-5))).toThrow(
      ValorInvalidoError,
    );
  });

  /*
    LA PARIDAD ENTRE LAS DOS CAPAS, VIGILADA.

    RN-03 se aplica en dos sitios: la rejilla no OFERTA un hueco a menos de 2 h, y
    la retencion no permite RESERVARLO. Son el mismo plazo visto desde los dos
    lados, y estan declarados por separado a proposito —el dominio de Citas no debe
    depender del de Disponibilidad—. Esta prueba es lo que impide que se separen: si
    alguien cambiara uno, aqui se veria.

    Es el mismo tipo de guarda que la E2E de disponibilidad aplica al predicado del
    EXCLUDE.
  */
  it('el margen coincide con la anticipacion minima de la rejilla', () => {
    expect(RetencionDeReserva.MARGEN_ANTES_MINUTOS).toBe(
      CalculadoraDeRejilla.ANTICIPACION_MINIMA_MINUTOS,
    );
  });
});

describe('RetencionDeReserva — vencimiento', () => {
  it('ha vencido un milisegundo despues del plazo', () => {
    const retencion = RetencionDeReserva.desdePersistencia(AHORA);

    expect(retencion.haVencido(new Date(AHORA.getTime() + 1))).toBe(true);
  });

  /*
    SEMIABIERTO, IGUAL QUE EL RESTO DEL SISTEMA.

    La que vence exactamente ahora todavia NO esta vencida. Es la misma convencion
    que usan las bandas horarias y el EXCLUDE, y el barrido la respeta con un `lt`
    estricto. Si una capa usara `<=` y la otra `<`, el borde se trataria distinto
    segun quien preguntara.
  */
  it('NO ha vencido en el instante exacto del plazo', () => {
    const retencion = RetencionDeReserva.desdePersistencia(AHORA);

    expect(retencion.haVencido(AHORA)).toBe(false);
  });

  it('minutosRestantes es negativo una vez vencida', () => {
    const retencion = RetencionDeReserva.desdePersistencia(AHORA);

    expect(
      retencion.minutosRestantes(new Date(AHORA.getTime() + 90 * 60_000)),
    ).toBe(-90);
  });

  it('desdePersistencia no valida: mapea una fila que ya existe', () => {
    const enElPasado = new Date('2020-01-01T00:00:00.000Z');

    expect(
      RetencionDeReserva.desdePersistencia(enElPasado).haVencido(AHORA),
    ).toBe(true);
  });
});

describe('La transicion que el barrido ejecuta', () => {
  /*
    El barrido mueve filas con `updateMany`, sin pasar por `Cita.cambiarEstado`, asi
    que la maquina de estados no lo vigila. Esta prueba fija que la transicion que
    ejecuta ES una de las validas: si alguien quitara EXPIRADA de las salidas de
    RESERVADA, el barrido se quedaria haciendo algo que el dominio ya no permite.
  */
  it('RESERVADA -> EXPIRADA es una transicion valida del dominio', () => {
    expect(esTransicionValida(EstadoCita.RESERVADA, EstadoCita.EXPIRADA)).toBe(
      true,
    );
  });

  it('EXPIRADA es terminal: el barrido no puede volver a moverla', () => {
    for (const destino of Object.values(EstadoCita)) {
      expect(esTransicionValida(EstadoCita.EXPIRADA, destino)).toBe(false);
    }
  });

  it('una cita EXPIRADA no ocupa agenda: su franja vuelve a ofertarse', () => {
    expect(
      [EstadoCita.CANCELADA, EstadoCita.EXPIRADA].every(
        (estado) => !esTransicionValida(estado, EstadoCita.AGENDADA),
      ),
    ).toBe(true);
  });
});
