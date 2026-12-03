import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import { PrismaFichaConfirmacionRepository } from './prisma-ficha-confirmacion.repository';

const base = {
  id: 'cita-1',
  paciente: { nombreCompleto: 'Paciente de prueba' },
  doctor: { nombrePublico: 'Dra. de prueba', especialidad: 'ENDODONCIA' },
  tipoTratamiento: { nombre: 'Tratamiento de prueba' },
  pagoConfirmadoEn: new Date('2026-12-02T15:00:00.000Z'),
  precioConfirmado: new Prisma.Decimal('150.01'),
  adelantoConfirmado: new Prisma.Decimal('45.01'),
  notificaciones: [],
  transacciones: [],
};

function construir(filas: unknown[]) {
  const findMany = jest.fn().mockResolvedValue(filas);
  const repositorio = new PrismaFichaConfirmacionRepository({
    cita: { findMany },
  } as unknown as PrismaService);
  return { repositorio, findMany };
}

it('lee el precio confirmado y el adelanto exacto sin consultar el precio actual', async () => {
  const { repositorio, findMany } = construir([base]);
  const datos = (
    await repositorio.consultarPropias(['cita-1'], 'paciente-1')
  ).get('cita-1');
  expect(datos).toMatchObject({
    total: '150.01',
    adelanto: '45.01',
    saldo: '105.00',
  });
  expect(findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({
        pacienteId: 'paciente-1',
        id: { in: ['cita-1'] },
      }),
    }),
  );
  expect(findMany.mock.calls[0][0].select.tipoTratamiento).toEqual({
    select: { nombre: true },
  });
});

it('una agendada sin constancia de pago no obtiene ficha', async () => {
  const { repositorio } = construir([
    {
      ...base,
      precioConfirmado: null,
      adelantoConfirmado: null,
      pagoConfirmadoEn: null,
    },
  ]);
  expect((await repositorio.consultarPropias(['cita-1'], 'p1')).size).toBe(0);
});

it('una confirmación antigua conserva el pago real y no inventa el total histórico', async () => {
  const { repositorio } = construir([
    {
      ...base,
      precioConfirmado: null,
      adelantoConfirmado: null,
      pagoConfirmadoEn: null,
      notificaciones: [{ creadoEn: base.pagoConfirmadoEn }],
      transacciones: [{ monto: new Prisma.Decimal('-45.00') }],
    },
  ]);
  expect(
    (await repositorio.consultarPropias(['cita-1'], 'p1')).get('cita-1'),
  ).toMatchObject({ total: null, adelanto: '45.00', saldo: null });
});

it('conserva los importes cero de un tratamiento gratuito confirmado', async () => {
  const { repositorio } = construir([
    {
      ...base,
      precioConfirmado: new Prisma.Decimal('0'),
      adelantoConfirmado: new Prisma.Decimal('0'),
    },
  ]);
  expect(
    (await repositorio.consultarPropias(['cita-1'], 'p1')).get('cita-1'),
  ).toMatchObject({ total: '0.00', adelanto: '0.00', saldo: '0.00' });
});
