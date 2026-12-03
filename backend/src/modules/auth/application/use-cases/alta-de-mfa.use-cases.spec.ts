import type { AuditoriaPort } from '../../../../shared/domain/ports/auditoria.port';
import type { CifradorPort } from '../../../fichas-clinicas/domain/ports/cifrador.port';
import { RolUsuario, Usuario } from '../../domain/entities/usuario.entity';
import {
  CodigoMfaInvalidoError,
  MfaNoIniciadoError,
  MfaYaActivoError,
} from '../../domain/errors/auth.errors';
import type {
  EstadoMfa,
  MfaRepositoryPort,
} from '../../domain/ports/mfa.repository.port';
import type { TotpPort } from '../../domain/ports/totp.port';
import type { UsuarioRepositoryPort } from '../../domain/ports/usuario.repository.port';
import { Email } from '../../domain/value-objects/email.vo';
import {
  CANTIDAD_DE_CODIGOS,
  hashearCodigoDeRecuperacion,
} from '../codigos-de-recuperacion';
import { ActivarMfaUseCase } from './activar-mfa.use-case';
import { ConfirmarMfaUseCase } from './confirmar-mfa.use-case';

/*
  EL ALTA DEL SEGUNDO FACTOR EN DOS PASOS, con la verificacion TOTP mockeada.

    Activar   genera el secreto, lo guarda CIFRADO y devuelve QR + otpauth. No
              activa nada todavia.
    Confirmar el primer codigo correcto activa el MFA y entrega diez codigos de
              recuperacion, de los que solo se guarda el hash.
*/

const ID = '6f1a0f3e-0000-4000-8000-0000000000c1';
const SECRETO = 'JBSWY3DPEHPK3PXP';

const cifrador: CifradorPort = {
  cifrar: (texto) => Buffer.from(`c:${texto}`),
  descifrar: (sobre) => sobre.toString('utf8').slice(2),
};

const totpMock = (): jest.Mocked<TotpPort> => ({
  generarSecreto: jest.fn().mockImplementation(() => SECRETO),
  uriDeAlta: jest.fn(
    (cuenta: string, secreto: string) =>
      `otpauth://totp/Duodent:${cuenta}?secret=${secreto}&issuer=Duodent`,
  ),
  imagenQr: jest.fn().mockImplementation(() => Promise.resolve('data:image/png;base64,QR')),
  verificar: jest.fn().mockImplementation((codigo: string, secreto: string) => codigo === '246810' && secreto === SECRETO ? 123 : null),
});

const mfaMock = (estado: EstadoMfa | null): jest.Mocked<MfaRepositoryPort> => ({
  leerEstado: jest.fn().mockImplementation(() => Promise.resolve(estado)),
  guardarSecretoPendiente: jest.fn().mockImplementation(() => Promise.resolve(true)),
  activar: jest.fn().mockImplementation(() => Promise.resolve(true)),
  registrarCodigoUsado: jest.fn().mockImplementation(() => Promise.resolve(true)),
  consumirCodigoDeRecuperacion: jest.fn(),
});

const cuenta = (mfaActivo: boolean) =>
  new Usuario({
    id: ID,
    email: Email.crear('recepcion@clinica.bo'),
    passwordHash: '$argon2id$v=19$x',
    rol: RolUsuario.RECEPCIONISTA,
    activo: true,
    mfaActivo,
    intentosFallidos: 0,
    bloqueadoHasta: null,
  });

describe('ActivarMfaUseCase', () => {
  const usuariosCon = (usuario: Usuario | null) =>
    ({
      buscarPorId: jest.fn().mockImplementation(() => Promise.resolve(usuario)),
    }) as unknown as UsuarioRepositoryPort;

  it('guarda el secreto CIFRADO y devuelve otpauth, QR y el secreto para teclear', async () => {
    const mfa = mfaMock(null);
    const caso = new ActivarMfaUseCase(usuariosCon(cuenta(false)), mfa, totpMock(), cifrador);

    const alta = await caso.ejecutar(ID);

    expect(alta.otpauthUrl).toBe(
      `otpauth://totp/Duodent:recepcion@clinica.bo?secret=${SECRETO}&issuer=Duodent`,
    );
    expect(alta.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(alta.secreto).toBe(SECRETO);

    const [, guardado] = mfa.guardarSecretoPendiente.mock.calls[0];
    expect(guardado).not.toContain(SECRETO);
    expect(cifrador.descifrar(Buffer.from(guardado, 'base64'))).toBe(SECRETO);
    // Solo pendiente: activar es cosa de la confirmacion.
    expect(mfa.activar).not.toHaveBeenCalled();
  });

  it('con el MFA ya activo: 409 y no pisa el secreto vigente', async () => {
    const mfa = mfaMock(null);
    const caso = new ActivarMfaUseCase(usuariosCon(cuenta(true)), mfa, totpMock(), cifrador);

    await expect(caso.ejecutar(ID)).rejects.toBeInstanceOf(MfaYaActivoError);
    expect(mfa.guardarSecretoPendiente).not.toHaveBeenCalled();
  });

  it('si otra pestana activo entre medias, el WHERE lo detecta: 409', async () => {
    const mfa = mfaMock(null);
    mfa.guardarSecretoPendiente.mockResolvedValue(false);
    const caso = new ActivarMfaUseCase(usuariosCon(cuenta(false)), mfa, totpMock(), cifrador);

    await expect(caso.ejecutar(ID)).rejects.toBeInstanceOf(MfaYaActivoError);
  });
});

describe('ConfirmarMfaUseCase (TOTP mockeado)', () => {
  const pendiente: EstadoMfa = {
    activo: false,
    secretoCifrado: cifrador.cifrar(SECRETO).toString('base64'),
  };
  const auditoria = (): jest.Mocked<AuditoriaPort> => ({
    registrar: jest.fn(),
    vaciarPendientes: jest.fn(),
  });

  it('el primer codigo correcto activa y entrega diez codigos; solo se guarda su hash', async () => {
    const mfa = mfaMock(pendiente);
    const registro = auditoria();
    const caso = new ConfirmarMfaUseCase(mfa, totpMock(), cifrador, registro);

    const { codigosDeRecuperacion } = await caso.ejecutar({ usuarioId: ID, codigo: '246810' });

    expect(codigosDeRecuperacion).toHaveLength(CANTIDAD_DE_CODIGOS);
    expect(new Set(codigosDeRecuperacion).size).toBe(CANTIDAD_DE_CODIGOS);
    codigosDeRecuperacion.forEach((codigo) =>
      expect(codigo).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/),
    );

    const [, hashes] = mfa.activar.mock.calls[0];
    expect(hashes).toEqual(codigosDeRecuperacion.map(hashearCodigoDeRecuperacion));
    expect(hashes.join()).not.toContain(codigosDeRecuperacion[0]);

    // El codigo de la activacion queda gastado: no sirve luego para entrar.
    expect(mfa.registrarCodigoUsado).toHaveBeenCalledWith(ID, 123, expect.any(String), '246810');
    expect(registro.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        accion: 'MFA_ACTIVADO',
        metadata: { codigosDeRecuperacion: CANTIDAD_DE_CODIGOS },
      }),
    );
  });

  it('un codigo erroneo no activa nada', async () => {
    const mfa = mfaMock(pendiente);
    const caso = new ConfirmarMfaUseCase(mfa, totpMock(), cifrador, auditoria());

    await expect(
      caso.ejecutar({ usuarioId: ID, codigo: '111111' }),
    ).rejects.toBeInstanceOf(CodigoMfaInvalidoError);
    expect(mfa.activar).not.toHaveBeenCalled();
  });

  it('sin alta iniciada: 409', async () => {
    const caso = new ConfirmarMfaUseCase(
      mfaMock({ activo: false, secretoCifrado: null }),
      totpMock(),
      cifrador,
      auditoria(),
    );

    await expect(
      caso.ejecutar({ usuarioId: ID, codigo: '246810' }),
    ).rejects.toBeInstanceOf(MfaNoIniciadoError);
  });

  it('ya activo: 409, no se regeneran los codigos', async () => {
    const mfa = mfaMock({ ...pendiente, activo: true });
    const caso = new ConfirmarMfaUseCase(mfa, totpMock(), cifrador, auditoria());

    await expect(
      caso.ejecutar({ usuarioId: ID, codigo: '246810' }),
    ).rejects.toBeInstanceOf(MfaYaActivoError);
    expect(mfa.activar).not.toHaveBeenCalled();
  });
});
