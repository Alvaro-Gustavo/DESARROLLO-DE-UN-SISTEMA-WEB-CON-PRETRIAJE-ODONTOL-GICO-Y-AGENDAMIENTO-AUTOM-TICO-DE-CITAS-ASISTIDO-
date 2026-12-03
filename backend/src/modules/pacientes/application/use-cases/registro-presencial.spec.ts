import { RegistrarPacienteUseCase } from './registrar-paciente.use-case';
import { PacienteRepositoryPort } from '../../domain/ports/paciente.repository.port';
import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import { CrearPacienteDto } from '../../presentation/dtos/crear-paciente.dto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

const datos = {
  nombreCompleto: 'Paciente presencial',
  fechaNacimiento: '1990-01-01',
  telefonoContacto: '70000123',
};
it('el alta sin cuenta exige la modalidad presencial explícita', async () => {
  const crear = jest.fn();
  const alta = new RegistrarPacienteUseCase(
    { crear } as unknown as PacienteRepositoryPort,
    { ahora: () => new Date('2026-12-02') },
  );
  await expect(alta.ejecutar(datos)).rejects.toBeInstanceOf(ValorInvalidoError);
  expect(crear).not.toHaveBeenCalled();
  await alta.ejecutar({ ...datos, registroPresencial: true });
  expect(crear).toHaveBeenCalledWith(
    expect.objectContaining({ usuarioId: null, registroPresencial: true }),
  );
});
it('el DTO admite el registro sin cuenta y rechaza omisiones fuera del mostrador', async () => {
  expect(
    await validate(
      plainToInstance(CrearPacienteDto, { ...datos, registroPresencial: true }),
    ),
  ).toHaveLength(0);
  expect(await validate(plainToInstance(CrearPacienteDto, datos))).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ property: 'usuarioId' }),
    ]),
  );
});

it.each([null, '', '   '])(
  'el alta presencial normaliza usuarioId vacío (%s) a ausencia de cuenta',
  async (usuarioId) => {
    const dto = plainToInstance(CrearPacienteDto, {
      ...datos,
      registroPresencial: true,
      usuarioId,
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.usuarioId).toBeUndefined();
  },
);
