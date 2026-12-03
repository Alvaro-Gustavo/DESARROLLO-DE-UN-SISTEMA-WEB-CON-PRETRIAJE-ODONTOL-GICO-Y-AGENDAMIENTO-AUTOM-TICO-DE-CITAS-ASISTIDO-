import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AgendamientoPresencialService } from './agendamiento-presencial.service';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { RolUsuario } from '../../auth/domain/entities/usuario.entity';
import { AgendarCitaDto } from '../presentation/dtos/agendar-cita.dto';

function entorno() {
  const claves = new Map<string, unknown>();
  const filas: Record<string, unknown>[] = [];
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue([{ bloqueada: true }]),
    claveIdempotencia: {
      findUnique: jest.fn(({ where }) =>
        Promise.resolve(claves.get(where.operacion_clave.clave) ?? null),
      ),
      create: jest.fn(({ data }) => {
        claves.set(data.clave, data);
        return Promise.resolve(data);
      }),
    },
    tipoTratamiento: {
      findFirst: jest.fn().mockResolvedValue({
        precioBase: new Prisma.Decimal('150.01'),
        duracionMinutos: 45,
      }),
    },
    paciente: {
      findUnique: jest.fn().mockResolvedValue({ id: 'paciente-1' }),
      create: jest.fn().mockResolvedValue({ id: 'paciente-nuevo' }),
    },
    cita: {
      create: jest.fn(({ data }) => {
        filas.push(data);
        return Promise.resolve({ ...data, id: 'cita-1' });
      }),
    },
    transaccionFinanciera: {
      create: jest.fn().mockResolvedValue({ id: 'pago-1' }),
    },
  };
  const prisma = {
    $transaction: (accion: (t: typeof tx) => unknown) => accion(tx),
  } as unknown as PrismaService;
  const avisos = { encolar: jest.fn().mockResolvedValue(undefined) };
  return {
    servicio: new AgendamientoPresencialService(prisma, avisos),
    tx,
    avisos,
    filas,
  };
}
const solicitante = { usuarioId: 'recepcion-1', rol: RolUsuario.RECEPCIONISTA };
const dto: AgendarCitaDto = {
  pacienteId: 'paciente-1',
  doctorId: 'doctor-1',
  tipoTratamientoId: 'tipo-1',
  fechaHoraInicio: '2030-01-10T14:00:00.000Z',
  fechaHoraFin: '2030-01-10T14:45:00.000Z',
  presencial: { pago: 'VERIFICADO', medio: 'EFECTIVO', porcentaje: 30 },
};

it('registra el adelanto exacto y devuelve la misma cita sin duplicar cobro ni avisos al reintentar', async () => {
  const e = entorno();
  await e.servicio.crear(dto, solicitante, 'intento-123');
  await e.servicio.crear(dto, solicitante, 'intento-123');
  expect(e.tx.cita.create).toHaveBeenCalledTimes(1);
  expect(e.tx.transaccionFinanciera.create).toHaveBeenCalledTimes(1);
  expect(e.tx.transaccionFinanciera.create.mock.calls[0][0].data.monto).toBe(
    '-45.01',
  );
  expect(e.filas[0].estado).toBe('AGENDADA');
  expect(e.filas[0].medioPago).toBe('EFECTIVO');
  expect(String(e.filas[0].adelantoConfirmado)).toBe('45.01');
  expect(e.avisos.encolar).toHaveBeenCalledTimes(1);
});
it('registra el 100% una sola vez y fija ese porcentaje en la ficha', async () => {
  const e = entorno();
  await e.servicio.crear(
    {
      ...dto,
      presencial: { pago: 'VERIFICADO', porcentaje: 100, medio: 'QR' },
    },
    solicitante,
    'total-123',
  );
  expect(e.tx.transaccionFinanciera.create.mock.calls[0][0].data.monto).toBe(
    '-150.01',
  );
  expect(e.filas[0].porcentajePago).toBe(100);
});
it('una reserva pendiente no registra dinero ni declara un pago verificado', async () => {
  const e = entorno();
  await e.servicio.crear(
    { ...dto, presencial: { pago: 'PENDIENTE' } },
    solicitante,
    'reserva-123',
  );
  expect(e.tx.transaccionFinanciera.create).not.toHaveBeenCalled();
  expect(e.filas[0].estado).toBe('RESERVADA');
  expect(e.filas[0].reservaExpiraEn).toBeInstanceOf(Date);
  expect(e.filas[0].pagoConfirmadoEn).toBeNull();
});
it('el paciente no puede invocar el flujo de pago del mostrador', async () => {
  const e = entorno();
  await expect(
    e.servicio.crear(
      dto,
      { ...solicitante, rol: RolUsuario.PACIENTE },
      'intento-123',
    ),
  ).rejects.toBeInstanceOf(ForbiddenException);
  expect(e.tx.cita.create).not.toHaveBeenCalled();
});
it('rechaza una duración distinta del tratamiento antes de guardar o cobrar', async () => {
  const e = entorno();
  await expect(
    e.servicio.crear(
      { ...dto, fechaHoraFin: '2030-01-10T15:00:00.000Z' },
      solicitante,
      'intento-123',
    ),
  ).rejects.toThrow('duración');
  expect(e.tx.cita.create).not.toHaveBeenCalled();
});

it('crea el paciente sin cuenta y usa su ID en la cita, sin duplicar paciente o cobro al reintentar', async () => {
  const e = entorno();
  const solicitud: AgendarCitaDto = {
    ...dto,
    pacienteId: undefined,
    presencial: {
      ...dto.presencial!,
      nuevoPaciente: {
        nombreCompleto: 'Paciente nuevo',
        telefonoContacto: '70000123',
        fechaNacimiento: '1990-01-01',
      },
    },
  };
  await e.servicio.crear(solicitud, solicitante, 'nuevo-123');
  await e.servicio.crear(solicitud, solicitante, 'nuevo-123');
  expect(e.tx.paciente.create).toHaveBeenCalledTimes(1);
  expect(e.tx.paciente.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      usuarioId: null,
      responsableUsuarioId: null,
      registroPresencial: true,
      nombreCompleto: 'Paciente nuevo',
    }),
  });
  expect(e.filas[0].pacienteId).toBe('paciente-nuevo');
  expect(e.tx.cita.create).toHaveBeenCalledTimes(1);
  expect(e.tx.transaccionFinanciera.create).toHaveBeenCalledTimes(1);
});

it('rechaza datos presenciales inválidos con un mensaje visible antes de escribir al paciente', async () => {
  const e = entorno();
  await expect(
    e.servicio.crear(
      {
        ...dto,
        pacienteId: undefined,
        presencial: {
          pago: 'VERIFICADO',
          nuevoPaciente: {
            nombreCompleto: 'Paciente nuevo',
            telefonoContacto: 'abc',
            fechaNacimiento: '1990-01-01',
          },
        },
      },
      solicitante,
      'invalido-123',
    ),
  ).rejects.toThrow('El telefono solo admite');
  expect(e.tx.paciente.create).not.toHaveBeenCalled();
  expect(e.tx.cita.create).not.toHaveBeenCalled();
});

it('no acepta paciente existente y nuevo a la vez', async () => {
  const e = entorno();
  await expect(
    e.servicio.crear(
      {
        ...dto,
        presencial: {
          pago: 'VERIFICADO',
          nuevoPaciente: {
            nombreCompleto: 'Paciente nuevo',
            telefonoContacto: '70000123',
            fechaNacimiento: '1990-01-01',
          },
        },
      },
      solicitante,
      'ambiguo-123',
    ),
  ).rejects.toBeInstanceOf(BadRequestException);
});

it('con pago verificado admite el minuto actual y conserva la retención para reservas pendientes', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2030-01-10T14:00:35.000Z'));
  try {
    const e = entorno();
    await e.servicio.crear(dto, solicitante, 'ahora-123');
    expect(e.filas[0].estado).toBe('AGENDADA');
    const pendiente = entorno();
    await expect(
      pendiente.servicio.crear(
        { ...dto, presencial: { pago: 'PENDIENTE' } },
        solicitante,
        'espera-123',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(pendiente.tx.cita.create).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});
