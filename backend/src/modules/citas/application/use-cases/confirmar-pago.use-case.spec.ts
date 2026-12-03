import type { NotificadorPort } from '../../../../shared/domain/ports/notificador.port';
import { PaginaDe } from '../../../../shared/domain/pagina';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { Dinero } from '../../../../shared/domain/value-objects/dinero.vo';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Cita, DatosNuevaCita } from '../../domain/entities/cita.entity';
import {
  CitaNoEncontradaError,
  ConfirmacionDePagoNoPermitidaError,
  ConfirmacionDeReservaFueraDeEstadoError,
  PrecioDeTratamientoNoDisponibleError,
} from '../../domain/errors/citas.errors';
import { CitaRepositoryPort } from '../../domain/ports/cita.repository.port';
import {
  ConfirmacionDePagoPort,
  DatosConfirmacionDePago,
  ResultadoConfirmacion,
} from '../../domain/ports/confirmacion-de-pago.port';
import { PrecioDeTratamientoPort } from '../../domain/ports/precio-de-tratamiento.port';
import type { CitaHistorica } from '../../domain/riesgo-inasistencia';
import { EstadoCita } from '../../domain/value-objects/estado-cita.vo';
import { RangoHorario } from '../../domain/value-objects/rango-horario.vo';
import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import { ConfirmarPagoDeReservaUseCase } from './confirmar-pago-de-reserva.use-case';

/*
  PRUEBAS DE LA CONFIRMACION DE PAGO (RN-06, RN-07) CON DOBLES.

  Lo que se verifica aqui son las DECISIONES del caso de uso: quien puede, que
  estado lo admite, que importe se manda al libro y que no se manda nada que el
  cliente haya podido elegir. La atomicidad de las tres escrituras NO se puede
  probar con dobles —es una propiedad del motor— y se verifica en la E2E.
*/

const CITA_ID = '11111111-1111-4111-8111-111111111111';
const PACIENTE_ID = '22222222-2222-4222-8222-222222222222';
const DOCTOR_ID = '33333333-3333-4333-8333-333333333333';
const TRATAMIENTO_ID = '44444444-4444-4444-8444-444444444444';
const USUARIO_ID = '55555555-5555-4555-8555-555555555555';
const CLAVE = '00000000-0000-4000-8000-0000000000aa';

const RECEPCION: Solicitante = {
  usuarioId: USUARIO_ID,
  rol: RolUsuario.RECEPCIONISTA,
};

const PLAZO = new Date('2027-03-15T18:00:00.000Z');

const citaReservada = (estado: EstadoCita = EstadoCita.RESERVADA): Cita =>
  Cita.reconstituir({
    id: CITA_ID,
    pacienteId: PACIENTE_ID,
    doctorId: DOCTOR_ID,
    tipoTratamientoId: TRATAMIENTO_ID,
    rango: RangoHorario.crear(
      '2027-03-16T14:00:00.000Z',
      '2027-03-16T14:30:00.000Z',
    ),
    estado,
    reservaExpiraEn: estado === EstadoCita.RESERVADA ? PLAZO : undefined,
    creadoPor: USUARIO_ID,
    creadoEn: new Date('2027-03-15T13:00:00.000Z'),
  });

/** Repositorio de citas que devuelve lo que se le diga y registra las lecturas. */
class CitasEspia implements CitaRepositoryPort {
  readonly leidas: string[] = [];

  constructor(private readonly respuestas: (Cita | null)[]) {}

  async buscarPorId(id: string): Promise<Cita | null> {
    this.leidas.push(id);
    // Se consume una respuesta por lectura: el caso de uso lee dos veces —antes
    // de escribir y despues— y las dos pueden devolver estados distintos.
    return this.respuestas.length > 1
      ? (this.respuestas.shift() as Cita | null)
      : this.respuestas[0];
  }

  crear(): Promise<Cita> {
    throw new Error('no se usa');
  }
  listar(): Promise<PaginaDe<Cita>> {
    throw new Error('no se usa');
  }
  historialDeAsistencia(): Promise<readonly CitaHistorica[]> {
    throw new Error('no se usa');
  }
  actualizarEstado(): Promise<Cita> {
    throw new Error('no se usa');
  }
  expirarReservasVencidas(): Promise<number> {
    throw new Error('no se usa');
  }
}

class PreciosFijos implements PrecioDeTratamientoPort {
  constructor(private readonly precio: string | null) {}

  async precioBaseDe(): Promise<Dinero | null> {
    return this.precio === null
      ? null
      : Dinero.desdeCadenaDecimal(this.precio);
  }
}

class ConfirmacionEspia implements ConfirmacionDePagoPort {
  readonly recibidos: DatosConfirmacionDePago[] = [];
  readonly consultados: Array<[string, string, string]> = [];

  constructor(
    private readonly resultado: Partial<ResultadoConfirmacion> = {},
    /** Lo que devuelve la consulta previa de la clave. null = nunca se uso. */
    private readonly yaUsada: ResultadoConfirmacion | null = null,
  ) {}

  async buscarResultado(
    operacion: string,
    clave: string,
    usuarioId: string,
  ): Promise<ResultadoConfirmacion | null> {
    this.consultados.push([operacion, clave, usuarioId]);
    return this.yaUsada;
  }

  async confirmar(
    datos: DatosConfirmacionDePago,
  ): Promise<ResultadoConfirmacion> {
    this.recibidos.push(datos);

    return {
      repetida: false,
      citaId: datos.citaId,
      transaccionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      ...this.resultado,
    };
  }
}

const montar = (opciones: {
  citas?: (Cita | null)[];
  precio?: string | null;
  resultado?: Partial<ResultadoConfirmacion>;
  yaUsada?: ResultadoConfirmacion | null;
}) => {
  const citas = new CitasEspia(opciones.citas ?? [citaReservada()]);
  const precios = new PreciosFijos(
    opciones.precio === undefined ? '150.00' : opciones.precio,
  );
  const confirmaciones = new ConfirmacionEspia(
    opciones.resultado,
    opciones.yaUsada ?? null,
  );

  const avisos: jest.Mocked<NotificadorPort> = {
    encolar: jest.fn().mockResolvedValue(undefined),
  };

  return {
    citas,
    confirmaciones,
    avisos,
    caso: new ConfirmarPagoDeReservaUseCase(
      citas,
      precios,
      confirmaciones,
      avisos,
    ),
  };
};

describe('ConfirmarPagoDeReserva — quien puede confirmar un cobro', () => {
  /*
    LA REGLA ECONOMICA DE RN-06, PROBADA.

    El adelanto existe como barrera contra el acaparamiento de agenda. Si el
    paciente pudiera confirmar su propio pago, la barrera dejaria de existir: se
    reservaria gratis declarando que ya pago.
  */
  it('un PACIENTE no puede confirmar su propia reserva', async () => {
    const { caso, confirmaciones } = montar({});

    await expect(
      caso.ejecutar(
        { citaId: CITA_ID, claveIdempotencia: CLAVE },
        { usuarioId: USUARIO_ID, rol: RolUsuario.PACIENTE },
      ),
    ).rejects.toThrow(ConfirmacionDePagoNoPermitidaError);

    // Y no se escribio nada: el rechazo ocurre antes de tocar el puerto.
    expect(confirmaciones.recibidos).toHaveLength(0);
  });

  it('un ODONTOLOGO tampoco: no maneja la caja', async () => {
    const { caso } = montar({});

    await expect(
      caso.ejecutar(
        { citaId: CITA_ID, claveIdempotencia: CLAVE },
        { usuarioId: USUARIO_ID, rol: RolUsuario.ODONTOLOGO },
      ),
    ).rejects.toThrow(ConfirmacionDePagoNoPermitidaError);
  });

  it.each([RolUsuario.RECEPCIONISTA, RolUsuario.SUPERADMIN])(
    '%s si puede',
    async (rol) => {
      const { caso } = montar({});

      const confirmacion = await caso.ejecutar(
        { citaId: CITA_ID, claveIdempotencia: CLAVE },
        { usuarioId: USUARIO_ID, rol },
      );

      expect(confirmacion.resultado.repetida).toBe(false);
    },
  );

  /*
    EL ORDEN IMPORTA: la clave se valida ANTES del rol.

    Una peticion sin cabecera es un 400 que no necesita haber consultado nada. Si
    el rol se comprobara primero, un paciente sin clave recibiria 403 y uno con
    clave malformada tambien — ocultando cual de los dos problemas tiene.
  */
  it('una clave invalida se rechaza sin llegar a leer la cita', async () => {
    const { caso, citas } = montar({});

    await expect(
      caso.ejecutar({ citaId: CITA_ID, claveIdempotencia: '' }, RECEPCION),
    ).rejects.toThrow(ValorInvalidoError);

    expect(citas.leidas).toHaveLength(0);
  });

  it('la clave ausente se rechaza igual que la invalida', async () => {
    const { caso } = montar({});

    await expect(
      caso.ejecutar(
        { citaId: CITA_ID, claveIdempotencia: undefined },
        RECEPCION,
      ),
    ).rejects.toThrow(ValorInvalidoError);
  });
});

describe('ConfirmarPagoDeReserva — que estado admite confirmacion', () => {
  it('una cita que no existe es 404', async () => {
    const { caso } = montar({ citas: [null] });

    await expect(
      caso.ejecutar({ citaId: CITA_ID, claveIdempotencia: CLAVE }, RECEPCION),
    ).rejects.toThrow(CitaNoEncontradaError);
  });

  /*
    LOS OCHO ESTADOS QUE NO SON RESERVADA SE RECHAZAN, y el mensaje nombra el
    estado encontrado: es lo unico que permite a recepcion saber que hacer. Si
    dice EXPIRADA, hay que reservar de nuevo; si dice AGENDADA, ya esta cobrado.
  */
  it.each(
    Object.values(EstadoCita).filter((e) => e !== EstadoCita.RESERVADA),
  )('rechaza la confirmacion de una cita %s', async (estado) => {
    const { caso, confirmaciones } = montar({ citas: [citaReservada(estado)] });

    await expect(
      caso.ejecutar({ citaId: CITA_ID, claveIdempotencia: CLAVE }, RECEPCION),
    ).rejects.toThrow(ConfirmacionDeReservaFueraDeEstadoError);

    expect(confirmaciones.recibidos).toHaveLength(0);
  });

  it('el error dice en que estado se encontro la cita', async () => {
    const { caso } = montar({ citas: [citaReservada(EstadoCita.EXPIRADA)] });

    await expect(
      caso.ejecutar({ citaId: CITA_ID, claveIdempotencia: CLAVE }, RECEPCION),
    ).rejects.toThrow(/EXPIRADA/u);
  });

  it('pide la transicion a AGENDADA, no a CONFIRMADA', async () => {
    const { caso, confirmaciones } = montar({});

    await caso.ejecutar(
      { citaId: CITA_ID, claveIdempotencia: CLAVE },
      RECEPCION,
    );

    // AGENDADA dice que el DINERO existe. CONFIRMADA sigue significando que el
    // paciente aviso que vendra (RN-15). Son dos confirmaciones distintas.
    expect(confirmaciones.recibidos[0].estadoDestino).toBe(EstadoCita.AGENDADA);
  });
});

describe('ConfirmarPagoDeReserva — el importe que llega al libro', () => {
  it('manda el 30% en NEGATIVO, calculado por el servidor', async () => {
    const { caso, confirmaciones } = montar({ precio: '150.00' });

    const confirmacion = await caso.ejecutar(
      { citaId: CITA_ID, claveIdempotencia: CLAVE },
      RECEPCION,
    );

    expect(confirmaciones.recibidos[0].montoAdelanto).toBe('-45.00');
    expect(confirmacion.adelanto.importe.aCadenaDecimal()).toBe('45.00');
  });

  /*
    EL COMANDO NO TIENE CAMPO DE IMPORTE, y esta prueba lo fija como contrato.

    Es la version ejecutable de «inexpresable, no prohibido»: no hay validacion
    que puentear porque no hay campo que enviar. Si alguien añadiera `monto` al
    comando, esto seguiria pasando — por eso la prueba mira las CLAVES del objeto
    que llega al puerto, que es donde un importe del cliente tendria que acabar.
  */
  it('el importe no puede venir del cliente: solo sale del precio base', async () => {
    const { caso, confirmaciones } = montar({ precio: '150.00' });

    await caso.ejecutar(
      {
        citaId: CITA_ID,
        claveIdempotencia: CLAVE,
        // Un cliente malicioso añadiendo campos al JSON: TypeScript no lo
        // compila, pero en tiempo de ejecucion el cuerpo es lo que llegue.
        ...({ monto: '-1.00', importe: '-1.00', adelanto: '-1.00' } as object),
      },
      RECEPCION,
    );

    expect(confirmaciones.recibidos[0].montoAdelanto).toBe('-45.00');
  });

  it('un tratamiento sin precio en el catalogo es 404, no un cobro inventado', async () => {
    const { caso, confirmaciones } = montar({ precio: null });

    await expect(
      caso.ejecutar({ citaId: CITA_ID, claveIdempotencia: CLAVE }, RECEPCION),
    ).rejects.toThrow(PrecioDeTratamientoNoDisponibleError);

    expect(confirmaciones.recibidos).toHaveLength(0);
  });

  it('un tratamiento gratuito confirma sin asentar nada', async () => {
    const { caso, confirmaciones } = montar({ precio: '0.00' });

    await caso.ejecutar(
      { citaId: CITA_ID, claveIdempotencia: CLAVE },
      RECEPCION,
    );

    // null y no '0.00': transacciones_financieras_monto_check prohibe el cero.
    expect(confirmaciones.recibidos[0].montoAdelanto).toBeNull();
  });

  it('redondea al alza tambien por esta via', async () => {
    const { caso, confirmaciones } = montar({ precio: '100.01' });

    await caso.ejecutar(
      { citaId: CITA_ID, claveIdempotencia: CLAVE },
      RECEPCION,
    );

    expect(confirmaciones.recibidos[0].montoAdelanto).toBe('-30.01');
  });
});

describe('ConfirmarPagoDeReserva — la identidad y la clave que viajan', () => {
  it('el usuario que asienta sale del token, no del cuerpo', async () => {
    const { caso, confirmaciones } = montar({});

    await caso.ejecutar(
      { citaId: CITA_ID, claveIdempotencia: CLAVE },
      RECEPCION,
    );

    expect(confirmaciones.recibidos[0].usuarioId).toBe(USUARIO_ID);
  });

  it('el paciente del asiento sale de la CITA, no de quien confirma', async () => {
    const { caso, confirmaciones } = montar({});

    await caso.ejecutar(
      { citaId: CITA_ID, claveIdempotencia: CLAVE },
      RECEPCION,
    );

    expect(confirmaciones.recibidos[0].pacienteId).toBe(PACIENTE_ID);
  });

  it('la clave viaja recortada y con su operacion', async () => {
    const { caso, confirmaciones } = montar({});

    await caso.ejecutar(
      { citaId: CITA_ID, claveIdempotencia: `  ${CLAVE}  ` },
      RECEPCION,
    );

    expect(confirmaciones.recibidos[0].clave).toBe(CLAVE);
    expect(confirmaciones.recibidos[0].operacion).toBe(
      'confirmar-pago-reserva',
    );
  });
});

describe('ConfirmarPagoDeReserva — la repeticion', () => {
  /*
    UNA REPETICION NO ES UN ERROR. Devuelve 200 con el resultado del intento
    original, que es lo que RN-07 promete: el reintento del cliente no tiene que
    distinguir «ya estaba hecho» de «no se pudo hacer».
  */
  it('una clave repetida devuelve el resultado original sin fallar', async () => {
    const { caso } = montar({
      citas: [citaReservada(), citaReservada(EstadoCita.AGENDADA)],
      resultado: {
        repetida: true,
        transaccionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      },
    });

    const confirmacion = await caso.ejecutar(
      { citaId: CITA_ID, claveIdempotencia: CLAVE },
      RECEPCION,
    );

    expect(confirmacion.resultado.repetida).toBe(true);
    expect(confirmacion.resultado.transaccionId).toBe(
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    );
  });

  /*
    SE DEVUELVE EL ESTADO REAL, no el que este intento habria producido.

    En una repeticion la cita puede haber avanzado mas desde el intento original
    —a CONFIRMADA, por ejemplo—. Devolver AGENDADA mostraria lo que esta peticion
    habria hecho, no lo que hay, y la pantalla de recepcion pintaria botones
    equivocados.
  */
  it('devuelve el estado releido, no el que habria producido', async () => {
    const { caso } = montar({
      citas: [citaReservada(), citaReservada(EstadoCita.CONFIRMADA)],
      resultado: { repetida: true },
    });

    const confirmacion = await caso.ejecutar(
      { citaId: CITA_ID, claveIdempotencia: CLAVE },
      RECEPCION,
    );

    expect(confirmacion.cita.estado).toBe(EstadoCita.CONFIRMADA);
  });
});

describe('La repeticion cortocircuita TODO lo demas', () => {
  const YA_USADA = {
    repetida: true,
    citaId: CITA_ID,
    transaccionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  };

  /*
    REGRESION DEL FALLO QUE ESTA SUITE ENCONTRO.

    La primera version comprobaba el estado ANTES de mirar la clave. El doble
    clic fallaba: al llegar el segundo intento la cita ya estaba AGENDADA, asi que
    respondia 409 «la cita no esta pendiente de pago». Cierto, e inutil — el
    cliente no puede distinguir «ya estaba cobrado» de «no se pudo cobrar», que es
    LA ambiguedad que RN-07 existe para eliminar. Un reintento tras un timeout
    habria dejado a recepcion creyendo que el cobro fallo.
  */
  it('una clave ya usada NO falla aunque la cita ya este AGENDADA', async () => {
    const { caso } = montar({
      citas: [citaReservada(EstadoCita.AGENDADA)],
      yaUsada: YA_USADA,
    });

    const confirmacion = await caso.ejecutar(
      { citaId: CITA_ID, claveIdempotencia: CLAVE },
      RECEPCION,
    );

    expect(confirmacion.resultado.repetida).toBe(true);
    expect(confirmacion.cita.estado).toBe(EstadoCita.AGENDADA);
    expect(confirmacion.resultado.transaccionId).toBe(YA_USADA.transaccionId);
  });

  it('tampoco falla si la cita acabo EXPIRADA o CANCELADA', async () => {
    for (const estado of [EstadoCita.EXPIRADA, EstadoCita.CANCELADA]) {
      const { caso } = montar({
        citas: [citaReservada(estado)],
        yaUsada: YA_USADA,
      });

      const confirmacion = await caso.ejecutar(
        { citaId: CITA_ID, claveIdempotencia: CLAVE },
        RECEPCION,
      );

      expect(confirmacion.resultado.repetida).toBe(true);
    }
  });

  it('una repeticion NO vuelve a escribir: el puerto de confirmacion no se toca', async () => {
    const { caso, confirmaciones } = montar({
      citas: [citaReservada(EstadoCita.AGENDADA)],
      yaUsada: YA_USADA,
    });

    await caso.ejecutar(
      { citaId: CITA_ID, claveIdempotencia: CLAVE },
      RECEPCION,
    );

    expect(confirmaciones.recibidos).toHaveLength(0);
    expect(confirmaciones.consultados).toHaveLength(1);
  });

  /*
    LA CLAVE SE CONSULTA DESPUES DEL ROL, no antes.

    Una repeticion no se re-autoriza —es la misma operacion, ya decidida— pero el
    rol SI se comprueba primero: de lo contrario un paciente podria usar la
    consulta de claves como oraculo para saber si una clave existe, que es
    informacion que no le corresponde.
  */
  it('un rol no autorizado se rechaza aunque la clave ya se hubiera usado', async () => {
    const { caso, confirmaciones } = montar({ yaUsada: YA_USADA });

    await expect(
      caso.ejecutar(
        { citaId: CITA_ID, claveIdempotencia: CLAVE },
        { usuarioId: USUARIO_ID, rol: RolUsuario.PACIENTE },
      ),
    ).rejects.toThrow(ConfirmacionDePagoNoPermitidaError);

    expect(confirmaciones.consultados).toHaveLength(0);
  });

  it('la consulta de la clave lleva la operacion y el usuario del token', async () => {
    const { caso, confirmaciones } = montar({});

    await caso.ejecutar(
      { citaId: CITA_ID, claveIdempotencia: CLAVE },
      RECEPCION,
    );

    expect(confirmaciones.consultados[0]).toEqual([
      'confirmar-pago-reserva',
      CLAVE,
      USUARIO_ID,
    ]);
  });

  it('si la clave apunta a una cita que ya no existe, es 404', async () => {
    const { caso } = montar({ citas: [null], yaUsada: YA_USADA });

    await expect(
      caso.ejecutar({ citaId: CITA_ID, claveIdempotencia: CLAVE }, RECEPCION),
    ).rejects.toThrow(CitaNoEncontradaError);
  });
});

describe('El plazo de retencion sobrevive a la confirmacion', () => {
  /*
    REGRESION DE UN FALLO REAL.

    `Cita.props()` omitia `reservaExpiraEn`, asi que cada `cambiarEstado`
    devolvia una cita sin plazo. No se habia notado porque hasta ahora ninguna
    transicion partia de una cita CON plazo: el barrido usa `updateMany` y no
    construye entidades. La confirmacion SI parte de una RESERVADA, de modo que
    el plazo se habria borrado justo al confirmarse el pago — lo contrario de lo
    que documenta `reservaExpiraEn`, que existe para dejar constancia de hasta
    cuando estuvo retenida la franja.
  */
  it('cambiarEstado conserva reservaExpiraEn', () => {
    const reservada = citaReservada();
    expect(reservada.reservaExpiraEn).toEqual(PLAZO);

    const confirmada = reservada.cambiarEstado(EstadoCita.AGENDADA);

    expect(confirmada.estado).toBe(EstadoCita.AGENDADA);
    expect(confirmada.reservaExpiraEn).toEqual(PLAZO);
  });

  it('lo conserva tambien a traves de varias transiciones', () => {
    const final = citaReservada()
      .cambiarEstado(EstadoCita.AGENDADA)
      .cambiarEstado(EstadoCita.CONFIRMADA)
      .cambiarEstado(EstadoCita.CHECKIN);

    expect(final.reservaExpiraEn).toEqual(PLAZO);
  });

  it('una cita sin plazo sigue sin tenerlo', () => {
    const agendada = citaReservada(EstadoCita.AGENDADA);

    expect(
      agendada.cambiarEstado(EstadoCita.CONFIRMADA).reservaExpiraEn,
    ).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
describe('ConfirmarPagoDeReserva — el correo «Cita Confirmada»', () => {
  it('una confirmacion real avisa PAGO_CONFIRMADO una sola vez', async () => {
    const { caso, avisos } = montar({});

    await caso.ejecutar({ citaId: CITA_ID, claveIdempotencia: CLAVE }, RECEPCION);

    expect(avisos.encolar).toHaveBeenCalledTimes(1);
    expect(avisos.encolar).toHaveBeenCalledWith({
      tipo: 'PAGO_CONFIRMADO',
      citaId: CITA_ID,
    });
  });

  it('una repeticion de la misma clave NO manda un segundo correo', async () => {
    const { caso, avisos } = montar({
      yaUsada: {
        repetida: true,
        citaId: CITA_ID,
        transaccionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      } as never,
    });

    await caso.ejecutar({ citaId: CITA_ID, claveIdempotencia: CLAVE }, RECEPCION);

    expect(avisos.encolar).not.toHaveBeenCalled();
  });

  it('la carrera perdida dentro de la transaccion tampoco avisa', async () => {
    const { caso, avisos } = montar({
      citas: [citaReservada(), citaReservada(EstadoCita.AGENDADA)],
      resultado: { repetida: true },
    });

    await caso.ejecutar({ citaId: CITA_ID, claveIdempotencia: CLAVE }, RECEPCION);

    expect(avisos.encolar).not.toHaveBeenCalled();
  });

  it('un rechazo (cita que no existe) no avisa', async () => {
    const { caso, avisos } = montar({ citas: [null] });

    await expect(
      caso.ejecutar({ citaId: CITA_ID, claveIdempotencia: CLAVE }, RECEPCION),
    ).rejects.toBeDefined();
    expect(avisos.encolar).not.toHaveBeenCalled();
  });
});
