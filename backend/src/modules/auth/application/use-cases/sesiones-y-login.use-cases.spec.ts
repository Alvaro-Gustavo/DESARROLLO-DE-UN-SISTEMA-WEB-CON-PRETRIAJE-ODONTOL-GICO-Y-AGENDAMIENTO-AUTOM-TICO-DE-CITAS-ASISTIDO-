import type { AuditoriaPort } from '../../../../shared/domain/ports/auditoria.port';
import { RefreshToken } from '../../domain/entities/refresh-token.entity';
import { RolUsuario, Usuario } from '../../domain/entities/usuario.entity';
import { TokenInvalidoError } from '../../domain/errors/auth.errors';
import type { PasswordHasherPort } from '../../domain/ports/password-hasher.port';
import type { RefreshTokenRepositoryPort } from '../../domain/ports/refresh-token.repository.port';
import type { SesionRepositoryPort } from '../../domain/ports/sesion.repository.port';
import type { TokenHasherPort } from '../../domain/ports/token-hasher.port';
import type { TokenServicePort } from '../../domain/ports/token-service.port';
import type { UsuarioRepositoryPort } from '../../domain/ports/usuario.repository.port';
import { Email } from '../../domain/value-objects/email.vo';
import { TokenPlano } from '../../domain/value-objects/token-plano.vo';
import type { EmisorDeSesion } from '../services/emisor-de-sesion.service';
import { CerrarSesionUseCase } from './cerrar-sesion.use-case';
import { LoginUseCase } from './login.use-case';
import { RefrescarTokenUseCase } from './refrescar-token.use-case';
import { RevocarSesionUseCase } from './sesiones-de-usuario.use-cases';

/*
  LO QUE EL CONTROL DE SESIONES Y EL MFA CAMBIAN EN LOS FLUJOS DE SIEMPRE.

    Login     con MFA activo, la contrasena correcta NO abre sesion.
    Refresh   el token nuevo hereda la sesion; su reutilizacion cierra esa
              sesion si sigue abierta.
    Logout    cierra la sesion y lo audita; una copia vieja no echa al titular.
*/

const AHORA = new Date('2026-10-12T15:00:00.000Z');
const ID = '6f1a0f3e-0000-4000-8000-0000000000d1';
const SESION = '6f1a0f3e-0000-4000-8000-0000000000d2';
const TOKEN = 'c'.repeat(64);

const auditoriaMock = (): jest.Mocked<AuditoriaPort> => ({
  registrar: jest.fn(),
  vaciarPendientes: jest.fn(),
});

const sesionesMock = (abierta = true): jest.Mocked<SesionRepositoryPort> => ({
  abrir: jest.fn(),
  estaAbierta: jest.fn().mockImplementation(() => Promise.resolve(abierta)),
  registrarUso: jest.fn().mockResolvedValue(undefined),
  cerrar: jest.fn().mockResolvedValue(abierta),
  cerrarTodasDelUsuario: jest.fn().mockImplementation(() => Promise.resolve(3)),
  listarDelUsuario: jest.fn(),
});

const usuario = (mfaActivo: boolean) =>
  new Usuario({
    id: ID,
    email: Email.crear('ana@clinica.bo'),
    passwordHash: '$argon2id$v=19$x',
    rol: RolUsuario.ODONTOLOGO,
    activo: true,
    mfaActivo,
    intentosFallidos: 2,
    bloqueadoHasta: null,
  });

const tokenHasher: TokenHasherPort = { hashear: () => 'hash' } as TokenHasherPort;

const registro = (extra: Partial<{ revocado: boolean; sesionId: string | null }> = {}) =>
  new RefreshToken({
    id: 'rt-1',
    usuarioId: ID,
    tokenHash: 'hash',
    expiraEn: new Date(AHORA.getTime() + 3_600_000),
    revocado: extra.revocado ?? false,
    creadoEn: AHORA,
    sesionId: extra.sesionId === undefined ? SESION : extra.sesionId,
  });

const refreshMock = (fila: RefreshToken | null) =>
  ({
    buscarPorHash: jest.fn().mockImplementation(() => Promise.resolve(fila)),
    guardar: jest.fn().mockResolvedValue(undefined),
    rotar: jest.fn().mockResolvedValue(true),
    revocarPorHash: jest.fn().mockResolvedValue(undefined),
    revocarTodosDelUsuario: jest.fn().mockResolvedValue(undefined),
  }) as unknown as jest.Mocked<RefreshTokenRepositoryPort>;

const tokensMock = () =>
  ({
    firmarAccessToken: jest.fn().mockImplementation(() => Promise.resolve('access')),
    duracionAccessTokenSegundos: () => 900,
    generarRefreshToken: () => TokenPlano.crear('d'.repeat(64)),
    duracionRefreshTokenSegundos: () => 604_800,
    firmarTokenMfa: jest.fn().mockImplementation(() => Promise.resolve('token-mfa')),
    duracionTokenMfaSegundos: () => 300,
  }) as unknown as jest.Mocked<TokenServicePort>;

describe('LoginUseCase con MFA activo', () => {
  function montar(mfaActivo: boolean) {
    const usuarios = {
      buscarPorEmail: jest.fn().mockImplementation(() => Promise.resolve(usuario(mfaActivo))),
      actualizarEstadoAutenticacion: jest.fn().mockResolvedValue(undefined),
      actualizarPasswordHash: jest.fn(),
    } as unknown as jest.Mocked<UsuarioRepositoryPort>;
    const hasher = {
      verificar: jest.fn().mockImplementation(() => Promise.resolve(true)),
      necesitaRehash: () => false,
    } as unknown as PasswordHasherPort;
    const emisor = {
      emitir: jest.fn().mockImplementation(() =>
        Promise.resolve({
          accessToken: 'access',
          duracionSegundos: 900,
          refreshTokenPlano: TokenPlano.crear('e'.repeat(64)),
          refreshTokenDuracionSegundos: 604_800,
          sesionId: SESION,
        }),
      ),
    } as unknown as jest.Mocked<EmisorDeSesion>;
    const tokens = tokensMock();

    const caso = new LoginUseCase(usuarios, hasher, { ahora: () => AHORA }, emisor, tokens);
    return { caso, usuarios, emisor };
  }

  const comando = {
    email: 'ana@clinica.bo',
    password: 'una-contrasena-larga',
    acceso: { ip: '203.0.113.5', navegador: 'Firefox' },
  };

  it('la contrasena correcta devuelve el token intermedio y NO abre sesion', async () => {
    const { caso, emisor, usuarios } = montar(true);

    const resultado = await caso.ejecutar(comando);

    expect(resultado).toEqual({
      tipo: 'MFA_REQUERIDO',
      tokenMfa: 'token-mfa',
      tokenMfaDuracionSegundos: 300,
    });
    expect(emisor.emitir).not.toHaveBeenCalled();
    // El contador NO se pone a cero hasta acertar el codigo.
    expect(usuarios.actualizarEstadoAutenticacion).not.toHaveBeenCalled();
  });

  it('sin MFA, abre la sesion con metodo PASSWORD y la IP de la peticion', async () => {
    const { caso, emisor } = montar(false);

    const resultado = await caso.ejecutar(comando);

    expect(resultado.tipo).toBe('SESION');
    expect(emisor.emitir).toHaveBeenCalledWith(expect.objectContaining({ id: ID }), {
      ...comando.acceso,
      metodo: 'PASSWORD',
      conMfa: false,
    });
  });
});

describe('RefrescarTokenUseCase y las sesiones', () => {
  function montar(fila: RefreshToken | null, sesionAbierta = true) {
    const refresh = refreshMock(fila);
    const sesiones = sesionesMock(sesionAbierta);
    const auditoria = auditoriaMock();
    const usuarios = {
      buscarPorId: jest.fn().mockImplementation(() => Promise.resolve(usuario(false))),
    } as unknown as UsuarioRepositoryPort;

    const caso = new RefrescarTokenUseCase(
      refresh,
      usuarios,
      tokensMock(),
      tokenHasher,
      { ahora: () => AHORA },
      sesiones,
      auditoria,
    );
    return { caso, refresh, sesiones, auditoria };
  }

  it('pide rotar el token dentro de la misma sesion', async () => {
    const { caso, refresh } = montar(registro());

    await caso.ejecutar({ refreshToken: TOKEN });

    expect(refresh.rotar).toHaveBeenCalledWith(
      'rt-1',
      expect.objectContaining({ sesionId: SESION }),
      AHORA,
    );
  });

  it('token revocado con la sesion ABIERTA: cierra su familia y se audita', async () => {
    const { caso, sesiones, auditoria } = montar(registro({ revocado: true }), true);

    await expect(caso.ejecutar({ refreshToken: TOKEN })).rejects.toBeInstanceOf(
      TokenInvalidoError,
    );

    expect(sesiones.cerrar).toHaveBeenCalledWith(
      ID,
      SESION,
      'REUTILIZACION_DE_TOKEN',
    );
    expect(sesiones.cerrarTodasDelUsuario).not.toHaveBeenCalled();
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        accion: 'SESION_REVOCADA',
        metadata: { motivo: 'REUTILIZACION_DE_TOKEN', sesionesCerradas: 1 },
      }),
    );
  });

  it('si pierde la rotacion y el token ya fue consumido, rechaza y revoca su sesion', async () => {
    const { caso, refresh, sesiones } = montar(registro());
    refresh.buscarPorHash.mockResolvedValueOnce(registro());
    refresh.buscarPorHash.mockResolvedValueOnce(registro({ revocado: true }));
    refresh.rotar.mockResolvedValueOnce(false);

    await expect(caso.ejecutar({ refreshToken: TOKEN })).rejects.toBeInstanceOf(
      TokenInvalidoError,
    );
    expect(sesiones.cerrar).toHaveBeenCalledWith(
      ID,
      SESION,
      'REUTILIZACION_DE_TOKEN',
    );
  });

  it('token revocado de una sesion YA CERRADA: se rechaza sin cerrar las demas', async () => {
    const { caso, sesiones, auditoria } = montar(registro({ revocado: true }), false);

    await expect(caso.ejecutar({ refreshToken: TOKEN })).rejects.toBeInstanceOf(
      TokenInvalidoError,
    );

    expect(sesiones.cerrarTodasDelUsuario).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('token revocado anterior a la tabla de sesiones: regla de siempre, cierre total', async () => {
    const { caso, sesiones } = montar(registro({ revocado: true, sesionId: null }));

    await expect(caso.ejecutar({ refreshToken: TOKEN })).rejects.toBeInstanceOf(
      TokenInvalidoError,
    );
    expect(sesiones.estaAbierta).not.toHaveBeenCalled();
    expect(sesiones.cerrarTodasDelUsuario).toHaveBeenCalled();
  });
});

describe('CerrarSesionUseCase y las sesiones', () => {
  function montar(fila: RefreshToken | null) {
    const refresh = refreshMock(fila);
    const sesiones = sesionesMock();
    const auditoria = auditoriaMock();
    const caso = new CerrarSesionUseCase(refresh, tokenHasher, sesiones, auditoria);
    return { caso, refresh, sesiones, auditoria };
  }

  it('cierra la sesion con motivo LOGOUT y audita LOGOUT', async () => {
    const { caso, sesiones, auditoria } = montar(registro());

    await caso.ejecutar({ refreshToken: TOKEN });

    expect(sesiones.cerrar).toHaveBeenCalledWith(ID, SESION, 'LOGOUT');
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        accion: 'LOGOUT',
        usuarioId: ID,
        recursoAfectado: `sesiones/${SESION}`,
      }),
    );
  });

  it('con una copia vieja (ya revocada) no cierra la sesion del titular', async () => {
    const { caso, sesiones, auditoria } = montar(registro({ revocado: true }));

    await caso.ejecutar({ refreshToken: TOKEN });

    expect(sesiones.cerrar).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });
});

describe('RevocarSesionUseCase', () => {
  it('cierra la sesion ajena y audita SESION_REVOCADA con el administrador como actor', async () => {
    const sesiones = sesionesMock();
    const auditoria = auditoriaMock();
    const caso = new RevocarSesionUseCase(sesiones, auditoria);

    await caso.ejecutar({ usuarioId: ID, sesionId: SESION, revocadaPor: 'admin-1' });

    expect(sesiones.cerrar).toHaveBeenCalledWith(ID, SESION, 'REVOCADA_POR_ADMIN');
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        accion: 'SESION_REVOCADA',
        usuarioId: 'admin-1',
        metadata: { motivo: 'REVOCADA_POR_ADMIN', titular: ID },
      }),
    );
  });

  it('sesion inexistente, ajena o ya cerrada: 404 y sin auditoria', async () => {
    const sesiones = sesionesMock();
    sesiones.cerrar.mockResolvedValue(false);
    const auditoria = auditoriaMock();
    const caso = new RevocarSesionUseCase(sesiones, auditoria);

    await expect(
      caso.ejecutar({ usuarioId: ID, sesionId: SESION, revocadaPor: 'admin-1' }),
    ).rejects.toThrow('Sesion no encontrada');
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });
});
