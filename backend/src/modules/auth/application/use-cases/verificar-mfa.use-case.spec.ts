import type { AuditoriaPort } from '../../../../shared/domain/ports/auditoria.port';
import type { CifradorPort } from '../../../fichas-clinicas/domain/ports/cifrador.port';
import { RolUsuario, Usuario } from '../../domain/entities/usuario.entity';
import {
  CodigoMfaInvalidoError,
  CuentaBloqueadaError,
  TokenInvalidoError,
} from '../../domain/errors/auth.errors';
import type {
  EstadoMfa,
  MfaRepositoryPort,
} from '../../domain/ports/mfa.repository.port';
import type { MetodoDelPrimerPaso, TokenServicePort } from '../../domain/ports/token-service.port';
import type { TotpPort } from '../../domain/ports/totp.port';
import type { UsuarioRepositoryPort } from '../../domain/ports/usuario.repository.port';
import { Email } from '../../domain/value-objects/email.vo';
import { TokenPlano } from '../../domain/value-objects/token-plano.vo';
import { hashearCodigoDeRecuperacion } from '../codigos-de-recuperacion';
import type { EmisorDeSesion } from '../services/emisor-de-sesion.service';
import { VerificarMfaUseCase } from './verificar-mfa.use-case';

/*
  EL SEGUNDO PASO DEL LOGIN, con la verificacion TOTP MOCKEADA: el doble de
  `TotpPort` decide que codigo es valido, asi que no hace falta manipular el
  reloj ni conocer el secreto. Lo que se prueba es lo que decide el caso de uso:

    1. Un codigo valido y no usado abre sesion CON MFA.
    2. Un codigo erroneo suma un intento fallido (el quinto bloquea).
    3. Un codigo ya usado (replay) se rechaza aunque sea valido para otplib.
    4. Un codigo de recuperacion se consume una vez y se audita.
    5. Sin token intermedio valido no se llega a mirar el codigo.
*/

const AHORA = new Date('2026-10-12T15:00:00.000Z');
const ID = '6f1a0f3e-0000-4000-8000-0000000000b1';
const CODIGO_BUENO = '123456';
const ACCESO = { ip: '203.0.113.9', navegador: 'Mozilla/5.0 (prueba)' };

const usuario = (extra: Partial<{ bloqueadoHasta: Date | null; rol: RolUsuario }> = {}) =>
  new Usuario({
    id: ID,
    email: Email.crear('ana@clinica.bo'),
    passwordHash: '$argon2id$v=19$x',
    rol: extra.rol ?? RolUsuario.ODONTOLOGO,
    activo: true,
    mfaActivo: true,
    intentosFallidos: 0,
    bloqueadoHasta: extra.bloqueadoHasta ?? null,
  });

function montar(
  opciones: {
    cuenta?: Usuario | null;
    estado?: EstadoMfa | null;
    tokenValido?: boolean;
    metodo?: MetodoDelPrimerPaso;
    codigoYaUsado?: boolean;
    recuperacionVigente?: string;
  } = {},
) {
  const tokens = {
    verificarTokenMfa: jest.fn().mockImplementation((token: string) =>
      opciones.tokenValido === false ||
      (token !== 'token-mfa' && token !== 'token-mfa-google')
        ? Promise.reject(new Error('firma invalida'))
        : Promise.resolve({
            usuarioId: ID,
            metodo: opciones.metodo ?? (token === 'token-mfa-google' ? 'GOOGLE' : 'PASSWORD'),
          }),
    ),
  } as unknown as jest.Mocked<TokenServicePort>;

  const usuarios = {
    buscarPorId: jest.fn().mockImplementation(() =>
      Promise.resolve(opciones.cuenta === undefined ? usuario() : opciones.cuenta),
    ),
    registrarIntentoFallido: jest.fn().mockResolvedValue(undefined),
    actualizarEstadoAutenticacion: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<UsuarioRepositoryPort>;

  const mfa: jest.Mocked<MfaRepositoryPort> = {
    leerEstado: jest.fn().mockImplementation(() =>
      Promise.resolve(
        opciones.estado === undefined
          ? { activo: true, secretoCifrado: Buffer.from('c:SECRETO').toString('base64') }
          : opciones.estado,
      ),
    ),
    guardarSecretoPendiente: jest.fn(),
    activar: jest.fn(),
    registrarCodigoUsado: jest.fn().mockImplementation(() =>
      Promise.resolve(opciones.codigoYaUsado !== true),
    ),
    consumirCodigoDeRecuperacion: jest.fn().mockImplementation((_id: string, hash: string) =>
      Promise.resolve(
        opciones.recuperacionVigente !== undefined &&
          hash === hashearCodigoDeRecuperacion(opciones.recuperacionVigente),
      ),
    ),
  };

  // LA VERIFICACION TOTP, MOCKEADA: solo CODIGO_BUENO vale, y solo con el
  // secreto que el cifrador doble devuelve al descifrar.
  const totp: jest.Mocked<TotpPort> = {
    generarSecreto: jest.fn(),
    uriDeAlta: jest.fn(),
    imagenQr: jest.fn(),
    verificar: jest.fn(
      (codigo: string, secreto: string) =>
        codigo === CODIGO_BUENO && secreto === 'SECRETO' ? 123 : null,
    ),
  };

  const cifrador: CifradorPort = {
    cifrar: (texto) => Buffer.from(`c:${texto}`),
    descifrar: (sobre) => sobre.toString('utf8').slice(2),
  };

  const auditoria: jest.Mocked<AuditoriaPort> = {
    registrar: jest.fn(),
    vaciarPendientes: jest.fn(),
  };

  const emisor = {
    emitir: jest.fn().mockImplementation(() =>
      Promise.resolve({
        accessToken: 'access',
        duracionSegundos: 900,
        refreshTokenPlano: TokenPlano.crear('b'.repeat(64)),
        refreshTokenDuracionSegundos: 604_800,
        sesionId: 'sesion-1',
      }),
    ),
  } as unknown as jest.Mocked<EmisorDeSesion>;

  const caso = new VerificarMfaUseCase(
    tokens,
    usuarios,
    mfa,
    totp,
    cifrador,
    auditoria,
    { ahora: () => AHORA },
    emisor,
  );

  return { caso, usuarios, mfa, totp, auditoria, emisor };
}

const comando = (codigo: string, tokenMfa: string | undefined = 'token-mfa') => ({
  tokenMfa,
  codigo,
  acceso: ACCESO,
});

describe('VerificarMfaUseCase (TOTP mockeado)', () => {
  it('codigo valido y no usado: abre la sesion marcada CON MFA', async () => {
    const { caso, emisor, mfa, usuarios } = montar();

    const sesion = await caso.ejecutar(comando(CODIGO_BUENO));

    expect(sesion.accessToken).toBe('access');
    expect(mfa.registrarCodigoUsado).toHaveBeenCalledWith(ID, 123, expect.any(String), CODIGO_BUENO);
    expect(emisor.emitir).toHaveBeenCalledWith(
      expect.objectContaining({ id: ID }),
      { ...ACCESO, metodo: 'PASSWORD', conMfa: true },
    );
    // El contador vuelve a cero solo ahora, al acertar el segundo factor.
    expect(usuarios.actualizarEstadoAutenticacion).toHaveBeenCalledWith(
      expect.objectContaining({ intentosFallidos: 0 }),
    );
  });

  it('codigo erroneo: suma un intento fallido y no emite nada', async () => {
    const { caso, emisor, usuarios } = montar();

    await expect(caso.ejecutar(comando('000000'))).rejects.toBeInstanceOf(
      CodigoMfaInvalidoError,
    );

    expect(emisor.emitir).not.toHaveBeenCalled();
    expect(usuarios.registrarIntentoFallido).toHaveBeenCalledWith(ID, AHORA);
    expect(usuarios.actualizarEstadoAutenticacion).not.toHaveBeenCalled();
  });

  it('replay: un codigo valido que ya se uso se rechaza', async () => {
    const { caso, emisor, totp } = montar({ codigoYaUsado: true });

    await expect(caso.ejecutar(comando(CODIGO_BUENO))).rejects.toBeInstanceOf(
      CodigoMfaInvalidoError,
    );

    // otplib lo dio por bueno; lo que lo para es `mfa_ultimo_codigo`.
    expect(totp.verificar).toHaveReturnedWith(123);
    expect(emisor.emitir).not.toHaveBeenCalled();
  });

  it('codigo de recuperacion vigente: entra, se consume y se audita', async () => {
    const { caso, emisor, auditoria, totp } = montar({
      recuperacionVigente: 'ABCDE-FGHJK',
    });

    // Se acepta escrito en minusculas y sin guion: se normaliza antes del hash.
    await caso.ejecutar(comando('abcdefghjk'));

    expect(totp.verificar).not.toHaveBeenCalled();
    expect(emisor.emitir).toHaveBeenCalledTimes(1);
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ accion: 'MFA_CODIGO_RECUPERACION_USADO', usuarioId: ID }),
    );
  });

  it('codigo de recuperacion inexistente o gastado: rechazado', async () => {
    const { caso, emisor } = montar({ recuperacionVigente: 'ABCDE-FGHJK' });

    await expect(caso.ejecutar(comando('ZZZZZ-ZZZZZ'))).rejects.toBeInstanceOf(
      CodigoMfaInvalidoError,
    );
    expect(emisor.emitir).not.toHaveBeenCalled();
  });

  it.each([
    ['sin cookie', undefined],
    ['con un token falsificado', 'otro-token'],
  ])('%s: sesion expirada, sin mirar el codigo', async (_caso, token) => {
    const { caso, totp, usuarios } = montar();

    // Sin el helper: su valor por defecto convertiria `undefined` en un token.
    await expect(
      caso.ejecutar({ tokenMfa: token, codigo: CODIGO_BUENO, acceso: ACCESO }),
    ).rejects.toBeInstanceOf(
      TokenInvalidoError,
    );
    expect(totp.verificar).not.toHaveBeenCalled();
    expect(usuarios.actualizarEstadoAutenticacion).not.toHaveBeenCalled();
  });

  it('cuenta bloqueada durante los 5 minutos del token: 429, sin mirar el codigo', async () => {
    const { caso, totp } = montar({
      cuenta: usuario({ bloqueadoHasta: new Date(AHORA.getTime() + 60_000) }),
    });

    await expect(caso.ejecutar(comando(CODIGO_BUENO))).rejects.toBeInstanceOf(
      CuentaBloqueadaError,
    );
    expect(totp.verificar).not.toHaveBeenCalled();
  });

  it('MFA desactivado entre medias: el token intermedio ya no vale', async () => {
    const { caso, emisor } = montar({
      estado: { activo: false, secretoCifrado: null },
    });

    await expect(caso.ejecutar(comando(CODIGO_BUENO))).rejects.toBeInstanceOf(
      TokenInvalidoError,
    );
    expect(emisor.emitir).not.toHaveBeenCalled();
  });

  it('si el primer paso fue Google, la sesion queda registrada como GOOGLE', async () => {
    const { caso, emisor } = montar();

    await caso.ejecutar(comando(CODIGO_BUENO, 'token-mfa-google'));

    expect(emisor.emitir).toHaveBeenCalledWith(
      expect.objectContaining({ id: ID }),
      { ...ACCESO, metodo: 'GOOGLE', conMfa: true },
    );
  });

  it('conserva el método Facebook después del MFA de un paciente', async () => {
    const { caso, emisor } = montar({
      metodo: 'FACEBOOK',
      cuenta: usuario({ rol: RolUsuario.PACIENTE }),
    });

    await caso.ejecutar(comando(CODIGO_BUENO));

    expect(emisor.emitir).toHaveBeenCalledWith(
      expect.objectContaining({ id: ID }),
      { ...ACCESO, metodo: 'FACEBOOK', conMfa: true },
    );
  });

  it('rechaza un token MFA de Facebook si el rol pasó a ser de personal', async () => {
    const { caso, emisor } = montar({ metodo: 'FACEBOOK' });

    await expect(caso.ejecutar(comando(CODIGO_BUENO))).rejects.toBeInstanceOf(TokenInvalidoError);
    expect(emisor.emitir).not.toHaveBeenCalled();
  });
});
