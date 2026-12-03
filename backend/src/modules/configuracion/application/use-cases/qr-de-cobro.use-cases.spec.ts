import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import {
  AccionAuditada,
  AuditoriaPort,
} from '../../../../shared/domain/ports/auditoria.port';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { AlmacenDeImagenesPort } from '../../../servicios-portal/domain/ports/almacen-de-imagenes.port';
import { QrDeCobroNoModificableError } from '../../domain/errors/configuracion.errors';
import { ConfiguracionRepositoryPort } from '../../domain/ports/configuracion.repository.port';
import { QrDeCobroUseCases } from './qr-de-cobro.use-cases';

/*
  QUE SE PRUEBA: quien puede cambiar la cuenta a la que pagan los pacientes, y
  que cada cambio deja rastro sin borrar el QR anterior.
*/

const PNG = new Uint8Array(512);
PNG.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const RUTA_VIEJA = '/uploads/sistema/0b5c1f2e-0000-4000-8000-000000000001.png';
const FECHA = new Date('2026-10-09T12:00:00.000Z');

function montar(actual: string | null = null) {
  const configuracion: jest.Mocked<ConfiguracionRepositoryPort> = {
    leer: jest
      .fn()
      .mockResolvedValue(
        actual === null ? null : { valor: actual, actualizadoEn: FECHA },
      ),
    guardar: jest
      .fn()
      .mockImplementation((_clave: string, valor: string) =>
        Promise.resolve({ valor, actualizadoEn: FECHA }),
      ),
  };
  const imagenes: jest.Mocked<AlmacenDeImagenesPort> = {
    guardar: jest
      .fn()
      .mockImplementation((nombre: string) =>
        Promise.resolve(`/uploads/sistema/${nombre}`),
      ),
    borrar: jest.fn().mockResolvedValue(undefined),
  };
  const auditoria: jest.Mocked<AuditoriaPort> = {
    registrar: jest.fn(),
    vaciarPendientes: jest.fn().mockResolvedValue(undefined),
  };

  return {
    casos: new QrDeCobroUseCases(configuracion, imagenes, auditoria),
    configuracion,
    imagenes,
    auditoria,
  };
}

describe('QrDeCobroUseCases', () => {
  it('sin configurar devuelve null, no un QR de ejemplo', async () => {
    const { casos } = montar();

    await expect(casos.obtener()).resolves.toEqual({
      qrUrl: null,
      actualizadoEn: null,
    });
  });

  it.each([RolUsuario.PACIENTE, RolUsuario.ODONTOLOGO])(
    '%s no puede cambiarlo: 403 sin escribir nada',
    async (rol) => {
      const { casos, imagenes, configuracion, auditoria } = montar();

      await expect(
        casos.reemplazar(PNG, { usuarioId: 'u-1', rol }),
      ).rejects.toBeInstanceOf(QrDeCobroNoModificableError);
      expect(imagenes.guardar).not.toHaveBeenCalled();
      expect(configuracion.guardar).not.toHaveBeenCalled();
      expect(auditoria.registrar).not.toHaveBeenCalled();
    },
  );

  it('recepcion lo cambia, se audita con la ruta anterior y NO se borra el viejo', async () => {
    const { casos, imagenes, auditoria } = montar(RUTA_VIEJA);

    const qr = await casos.reemplazar(PNG, {
      usuarioId: 'u-recepcion',
      rol: RolUsuario.RECEPCIONISTA,
    });

    expect(qr.qrUrl).toMatch(/^\/uploads\/sistema\/[0-9a-f-]{36}\.png$/u);
    expect(imagenes.borrar).not.toHaveBeenCalled();
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        accion: AccionAuditada.QR_DE_COBRO_REEMPLAZADO,
        usuarioId: 'u-recepcion',
        metadata: expect.objectContaining({
          anterior: RUTA_VIEJA,
          nuevo: qr.qrUrl,
        }) as unknown,
      }),
    );
  });

  it('un archivo que no es imagen se rechaza antes de tocar el disco', async () => {
    const { casos, imagenes } = montar();
    const pdf = new Uint8Array(512);
    pdf.set([0x25, 0x50, 0x44, 0x46]);

    await expect(
      casos.reemplazar(pdf, { usuarioId: 'u-1', rol: RolUsuario.SUPERADMIN }),
    ).rejects.toBeInstanceOf(ValorInvalidoError);
    expect(imagenes.guardar).not.toHaveBeenCalled();
  });
});
