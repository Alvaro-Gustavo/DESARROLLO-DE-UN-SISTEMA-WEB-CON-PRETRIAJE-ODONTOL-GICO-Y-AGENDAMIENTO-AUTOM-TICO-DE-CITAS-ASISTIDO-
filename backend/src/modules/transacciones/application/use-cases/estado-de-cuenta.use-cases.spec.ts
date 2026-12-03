import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import {
  EstadoDeCuentaNoPermitidoError,
  ReferenciaDeTransaccionNoEncontradaError,
} from '../../domain/errors/transacciones.errors';
import { EstadoDeCuentaPort } from '../../domain/ports/estado-de-cuenta.port';
import { TransaccionFinancieraRepositoryPort } from '../../domain/ports/transaccion-financiera.repository.port';
import { TipoMovimientoFinanciero } from '../../domain/value-objects/tipo-movimiento.vo';
import { EstadoDeCuentaUseCases } from './estado-de-cuenta.use-cases';

/*
  QUE SE PRUEBA: que solo recepcion entra, que el saldo sale de TODO el ledger
  con sus signos, y que un abono se asienta como PAGO negativo y solo contra
  una cita del propio paciente.
*/

const PACIENTE = '6f1a0f3e-0000-4000-8000-000000000001';
const RECEPCION = { usuarioId: 'u-recepcion', rol: RolUsuario.RECEPCIONISTA };

function montar(referenciasValidas = true) {
  const estados: jest.Mocked<EstadoDeCuentaPort> = {
    leer: jest.fn().mockResolvedValue({
      paciente: { id: PACIENTE, nombreCompleto: 'Paciente Prueba' },
      sumasPorTipo: {
        [TipoMovimientoFinanciero.CARGO]: 50000n,
        [TipoMovimientoFinanciero.PAGO]: -20000n,
        [TipoMovimientoFinanciero.REEMBOLSO]: 1000n,
        [TipoMovimientoFinanciero.AJUSTE]: -500n,
      },
      movimientos: [],
      totalMovimientos: 4,
    }),
    referenciasValidas: jest.fn().mockResolvedValue(referenciasValidas),
  };
  const ledger: jest.Mocked<TransaccionFinancieraRepositoryPort> = {
    registrar: jest.fn().mockImplementation((datos) => Promise.resolve(datos)),
    buscarPorId: jest.fn(),
    listar: jest.fn(),
  };
  return {
    casos: new EstadoDeCuentaUseCases(estados, ledger),
    estados,
    ledger,
  };
}

describe('EstadoDeCuentaUseCases', () => {
  it.each([RolUsuario.ODONTOLOGO, RolUsuario.SUPERADMIN, RolUsuario.PACIENTE])(
    '%s no ve el estado de cuenta ni registra abonos (403)',
    async (rol) => {
      const { casos, estados, ledger } = montar();
      const solicitante = { usuarioId: 'u-1', rol };

      await expect(casos.obtener(PACIENTE, solicitante)).rejects.toBeInstanceOf(
        EstadoDeCuentaNoPermitidoError,
      );
      await expect(
        casos.registrarAbono(
          { pacienteId: PACIENTE, citaId: null, monto: '10.00' },
          solicitante,
        ),
      ).rejects.toBeInstanceOf(EstadoDeCuentaNoPermitidoError);
      expect(estados.leer).not.toHaveBeenCalled();
      expect(ledger.registrar).not.toHaveBeenCalled();
    },
  );

  it('el saldo es la suma de todo el ledger con sus signos', async () => {
    const { casos } = montar();

    const estado = await casos.obtener(PACIENTE, RECEPCION);

    expect(estado.costoTotalCentavos).toBe(50000n);
    expect(estado.abonadoCentavos).toBe(20000n);
    // 500.00 - 200.00 + 10.00 - 5.00
    expect(estado.saldoCentavos).toBe(30500n);
  });

  it('un abono positivo se asienta como PAGO negativo', async () => {
    const { casos, ledger } = montar();

    await casos.registrarAbono(
      { pacienteId: PACIENTE, citaId: null, monto: '150.50' },
      RECEPCION,
    );

    const datos = ledger.registrar.mock.calls[0][0];
    expect(datos.tipoMovimiento).toBe(TipoMovimientoFinanciero.PAGO);
    expect(datos.monto.centavos).toBe(-15050n);
    expect(datos.registradoPor).toBe('u-recepcion');
  });

  it.each(['0', '0.00', '-10.00'])(
    'un importe %s se rechaza sin escribir',
    async (monto) => {
      const { casos, ledger } = montar();

      await expect(
        casos.registrarAbono(
          { pacienteId: PACIENTE, citaId: null, monto },
          RECEPCION,
        ),
      ).rejects.toBeInstanceOf(ValorInvalidoError);
      expect(ledger.registrar).not.toHaveBeenCalled();
    },
  );

  it('una cita que no es del paciente da 404 sin escribir', async () => {
    const { casos, ledger } = montar(false);

    await expect(
      casos.registrarAbono(
        { pacienteId: PACIENTE, citaId: 'cita-ajena', monto: '10.00' },
        RECEPCION,
      ),
    ).rejects.toBeInstanceOf(ReferenciaDeTransaccionNoEncontradaError);
    expect(ledger.registrar).not.toHaveBeenCalled();
  });
});
