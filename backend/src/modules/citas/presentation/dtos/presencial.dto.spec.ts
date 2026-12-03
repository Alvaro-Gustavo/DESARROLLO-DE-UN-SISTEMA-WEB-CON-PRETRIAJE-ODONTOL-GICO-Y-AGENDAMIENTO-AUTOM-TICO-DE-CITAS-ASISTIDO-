import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AgendarCitaDto } from './agendar-cita.dto';
const solicitud = {
  doctorId: '11111111-1111-4111-8111-111111111111',
  tipoTratamientoId: '22222222-2222-4222-8222-222222222222',
  fechaHoraInicio: '2030-01-10T14:00:00.000Z',
  fechaHoraFin: '2030-01-10T14:45:00.000Z',
  presencial: {
    pago: 'VERIFICADO',
    nuevoPaciente: {
      nombreCompleto: 'Paciente nuevo',
      telefonoContacto: '70000123',
      fechaNacimiento: '1990-01-01',
    },
  },
};
it('acepta los datos nuevos sin exigir ID, correo o contraseña', async () => {
  expect(
    await validate(plainToInstance(AgendarCitaDto, solicitud), {
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  ).toHaveLength(0);
});
it('valida el objeto anidado y rechaza campos de cuenta web', async () => {
  const errores = await validate(
    plainToInstance(AgendarCitaDto, {
      ...solicitud,
      presencial: {
        ...solicitud.presencial,
        nuevoPaciente: { ...solicitud.presencial.nuevoPaciente, email: '' },
      },
    }),
    { whitelist: true, forbidNonWhitelisted: true },
  );
  expect(errores).not.toHaveLength(0);
});
