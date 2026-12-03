/** @jest-environment node */

import { crearPdfConfirmacion } from './pdf-confirmacion';
import type { CitaRespuesta } from '@/types/api';

const cita = {
  id: '6f1a0f3e-0000-4000-8000-0000000000d1',
  duracionMinutos: 45,
  fechaHoraInicio: '2026-12-03T14:00:00.000Z',
  confirmacion: {
    paciente: 'José Pérez',
    tratamiento: 'Limpieza dental',
    profesional: 'Dra. Ana',
    especialidad: 'ODONTOLOGIA_GENERAL',
    total: '150.00',
    adelanto: '45.00',
    saldo: '105.00',
    verificadoEn: '2026-12-02T17:00:00.000Z',
  },
} as CitaRespuesta;

it('genera un PDF A4 real con una página para la ficha habitual', async () => {
  const pdf = await crearPdfConfirmacion(cita);
  expect(pdf.getNumberOfPages()).toBe(1);
  expect(pdf.internal.pageSize.getWidth()).toBeCloseTo(210, 0);
  expect(pdf.output().startsWith('%PDF-')).toBe(true);
});

it('distribuye textos largos sin perderlos y conserva la compatibilidad con montos antiguos', async () => {
  const pdf = await crearPdfConfirmacion({
    ...cita,
    confirmacion: {
      ...cita.confirmacion!,
      paciente: 'Apellido extenso '.repeat(12),
      profesional: 'Especialista '.repeat(10),
      tratamiento: 'Tratamiento extenso '.repeat(5),
      total: null,
      adelanto: null,
      saldo: null,
    },
  });
  expect(pdf.getNumberOfPages()).toBeGreaterThanOrEqual(1);
  expect(pdf.getNumberOfPages()).toBeLessThanOrEqual(2);
  expect(pdf.output('arraybuffer').byteLength).toBeGreaterThan(1000);
});

it('rechaza una cita sin confirmación de pago', async () => {
  await expect(
    crearPdfConfirmacion({ ...cita, confirmacion: null }),
  ).rejects.toThrow('confirmación de pago');
});
