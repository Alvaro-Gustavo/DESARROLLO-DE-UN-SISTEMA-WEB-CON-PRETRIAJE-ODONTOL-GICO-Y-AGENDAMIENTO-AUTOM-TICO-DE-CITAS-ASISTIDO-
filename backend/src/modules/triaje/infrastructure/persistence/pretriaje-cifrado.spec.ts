import { PrismaTriajeRepository } from './prisma-triaje.repository';
import { PrismaTriajeDeCitaRepository } from '../../../citas/infrastructure/persistence/prisma-triaje-de-cita.repository';
import { PrismaService } from '../../../../shared/infrastructure/prisma/prisma.service';
import { AesGcmCifrador } from '../../../fichas-clinicas/infrastructure/services/aes-gcm-cifrador.service';
import { ConfigService } from '@nestjs/config';
import type { ClasificacionDeTriaje } from '../../domain/contrato-clasificacion';

const cifrador = new AesGcmCifrador(
  new ConfigService({ CIFRADO_CLAVE_MAESTRA: 'ab'.repeat(32) }),
);
const motivo = 'Dolor intenso desde ayer.\n  No pude dormir.';
it('persiste el texto exacto cifrado y no lo devuelve en la respuesta del clasificador', async () => {
  const crear = jest.fn(({ data }) =>
    Promise.resolve({ ...data, id: 'sesion-1', creadoEn: new Date() }),
  );
  const repo = new PrismaTriajeRepository(
    { triajeSesion: { create: crear } } as unknown as PrismaService,
    cifrador,
  );
  const sesion = await repo.crear({
    pacienteId: 'p1',
    descripcionOriginal: motivo,
    clasificacion: {
      urgencia: 'ALTA',
      especialidadSugerida: 'ENDODONCIA',
      razonamientoOrientativo: 'Valorar la molestia.',
    } as ClasificacionDeTriaje,
    modelo: 'prueba',
    versionPrompt: 'prueba',
    redacciones: {},
  });
  const datos = crear.mock.calls[0][0].data;
  expect(Buffer.from(datos.descripcionCifrada).toString('utf8')).not.toContain(
    motivo,
  );
  expect(cifrador.descifrar(Buffer.from(datos.descripcionCifrada))).toBe(
    motivo,
  );
  expect(JSON.stringify(sesion)).not.toContain(motivo);
});
it('la proyección clínica filtra también por doctor en la consulta y descifra sin alterar el motivo', async () => {
  const findMany = jest
    .fn()
    .mockResolvedValue([
      {
        id: 'sesion-1',
        descripcionCifrada: cifrador.cifrar(motivo),
        urgencia: 'ALTA',
        especialidadSugerida: 'ENDODONCIA',
        resumenClasificacion: {
          razonamientoOrientativo: 'Valorar la molestia.',
        },
        creadoEn: new Date(),
      },
    ]);
  const repo = new PrismaTriajeDeCitaRepository(
    { triajeSesion: { findMany } } as unknown as PrismaService,
    cifrador,
  );
  const resultado = await repo.resumenesClinicos(
    ['sesion-1'],
    'doctor-asignado',
  );
  expect(findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        id: { in: ['sesion-1'] },
        citas: { some: { doctorId: 'doctor-asignado' } },
      },
    }),
  );
  expect(resultado.get('sesion-1')?.descripcionOriginal).toBe(motivo);
});
