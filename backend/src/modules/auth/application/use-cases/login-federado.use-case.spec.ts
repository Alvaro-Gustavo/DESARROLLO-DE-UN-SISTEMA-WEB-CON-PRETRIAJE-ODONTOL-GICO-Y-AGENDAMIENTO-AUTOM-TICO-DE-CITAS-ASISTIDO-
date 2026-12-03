import type { AuditoriaPort } from '../../../../shared/domain/ports/auditoria.port';
import type { PerfilPacientePort } from '../../../../shared/domain/ports/perfil-paciente.port';
import { RolUsuario, Usuario } from '../../domain/entities/usuario.entity';
import {
  AccesoFederadoSoloPacientesError,
  CorreoFederadoNoVerificadoError,
  CuentaBloqueadaError,
  CuentaInactivaError,
  IdentidadFederadaInvalidaError,
} from '../../domain/errors/auth.errors';
import { CorreoYaRegistradoError } from '../../domain/errors/usuarios.errors';
import type { AdministracionUsuariosRepositoryPort } from '../../domain/ports/administracion-usuarios.repository.port';
import type { PasswordHasherPort } from '../../domain/ports/password-hasher.port';
import type { UsuarioRepositoryPort } from '../../domain/ports/usuario.repository.port';
import type { IdentidadFederada } from '../../domain/ports/verificador-identidad-federada.port';
import type { TokenServicePort } from '../../domain/ports/token-service.port';
import { Email } from '../../domain/value-objects/email.vo';
import { TokenPlano } from '../../domain/value-objects/token-plano.vo';
import type { EmisorDeSesion } from '../services/emisor-de-sesion.service';
import { LoginFederadoUseCase } from './login-federado.use-case';

/**
 * Lo que se prueba es lo que impide que el alta automatica sea una puerta
 * trasera:
 *
 *   1. Solo crea cuentas PACIENTE, y solo con correo VERIFICADO por Google.
 *   2. Una cuenta existente de PACIENTE entra; una de PERSONAL recibe 403
 *      (Google no pasa por el MFA del personal).
 *   3. No se salta el bloqueo ni la desactivacion.
 *   4. La contrasena de la cuenta creada es aleatoria (nadie la conoce).
 */
describe('LoginFederadoUseCase (Google OAuth, alta de pacientes)', () => {
  const AHORA = new Date('2026-10-11T12:00:00.000Z');
  const ID_NUEVO = '22222222-2222-4222-8222-222222222222';

  const identidad = (
    parcial: Partial<IdentidadFederada> = {},
  ): IdentidadFederada => ({
    email: 'Lucia.Perez@Gmail.com',
    emailVerificado: true,
    nombre: 'Lucia Perez',
    ...parcial,
  });

  function usuarioDe(
    parcial: Partial<{
      id: string;
      rol: RolUsuario;
      activo: boolean;
      bloqueadoHasta: Date | null;
      email: string;
      mfaActivo: boolean;
    }> = {},
  ): Usuario {
    return new Usuario({
      id: parcial.id ?? '11111111-1111-4111-8111-111111111111',
      email: Email.crear(parcial.email ?? 'lucia.perez@gmail.com'),
      passwordHash: '$argon2id$v=19$m=65536,p=1,t=3$sal$hash',
      rol: parcial.rol ?? RolUsuario.PACIENTE,
      activo: parcial.activo ?? true,
      mfaActivo: parcial.mfaActivo ?? false,
      intentosFallidos: 0,
      bloqueadoHasta: parcial.bloqueadoHasta ?? null,
    });
  }

  function montar(opciones: {
    existente?: Usuario | null;
    conFicha?: boolean;
    altaChoca?: boolean;
  }) {
    const buscados: string[] = [];
    let busquedas = 0;

    const usuarios: jest.Mocked<UsuarioRepositoryPort> = {
      buscarPorEmail: jest.fn((email: Email) => {
        buscados.push(email.valor);
        busquedas += 1;
        // En la carrera, la segunda busqueda encuentra la cuenta de la ganadora.
        if (opciones.altaChoca === true && busquedas > 1) {
          return Promise.resolve(usuarioDe({ id: ID_NUEVO }));
        }
        return Promise.resolve(opciones.existente ?? null);
      }),
      buscarPorId: jest.fn(),
      actualizarEstadoAutenticacion: jest.fn().mockResolvedValue(undefined),
      actualizarPasswordHash: jest.fn(),
    } as unknown as jest.Mocked<UsuarioRepositoryPort>;

    const cuentas = {
      crear: jest.fn((datos: { email: Email; rol: RolUsuario }) =>
        opciones.altaChoca === true
          ? Promise.reject(new CorreoYaRegistradoError())
          : Promise.resolve(
              usuarioDe({ id: ID_NUEVO, rol: datos.rol, email: datos.email.valor }),
            ),
      ),
    } as unknown as jest.Mocked<AdministracionUsuariosRepositoryPort>;

    const hasher = {
      hashear: jest.fn().mockResolvedValue('$argon2id$v=19$aleatorio'),
    } as unknown as jest.Mocked<PasswordHasherPort>;

    const perfiles: PerfilPacientePort = {
      resolverPacienteIdPorUsuario: () =>
        Promise.resolve(opciones.conFicha === true ? 'paciente-1' : null),
    };

    const auditoria: jest.Mocked<AuditoriaPort> = {
      registrar: jest.fn(),
      vaciarPendientes: jest.fn(),
    };

    const emisor = {
      emitir: jest.fn(() =>
        Promise.resolve({
          accessToken: 'access',
          duracionSegundos: 900,
          refreshTokenPlano: TokenPlano.crear('a'.repeat(64)),
          refreshTokenDuracionSegundos: 604_800,
        }),
      ),
    } as unknown as jest.Mocked<EmisorDeSesion>;

    const tokens = {
      firmarTokenMfa: jest.fn().mockResolvedValue('token-mfa'),
      duracionTokenMfaSegundos: () => 300,
    } as unknown as jest.Mocked<TokenServicePort>;

    const caso = new LoginFederadoUseCase(
      usuarios,
      cuentas,
      hasher,
      perfiles,
      auditoria,
      { ahora: () => AHORA },
      emisor,
      tokens,
    );

    return { caso, usuarios, cuentas, hasher, auditoria, emisor, buscados, tokens };
  }

  const ACCESO = { ip: '203.0.113.7', navegador: 'Mozilla/5.0 (prueba)' };

  it('correo nuevo: crea la cuenta como PACIENTE, la audita y pide la ficha', async () => {
    const { caso, cuentas, auditoria, emisor } = montar({ existente: null });

    const resultado = await caso.ejecutar({ identidad: identidad(), acceso: ACCESO });

    expect(cuentas.crear).toHaveBeenCalledWith(
      expect.objectContaining({ rol: RolUsuario.PACIENTE }),
    );
    expect(resultado).toMatchObject({
      cuentaNueva: true,
      fichaPendiente: true,
      usuario: { id: ID_NUEVO, rol: RolUsuario.PACIENTE },
    });
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        accion: 'USUARIO_CREADO',
        metadata: { rol: RolUsuario.PACIENTE, origen: 'GOOGLE' },
      }),
    );
    expect(emisor.emitir).toHaveBeenCalledTimes(1);
  });

  it('la cuenta nueva lleva una contrasena aleatoria, no derivada del correo', async () => {
    const { caso, hasher } = montar({ existente: null });

    await caso.ejecutar({ identidad: identidad(), acceso: ACCESO });

    const plana = (
      hasher.hashear.mock.calls[0][0] as { exponerParaHashear: () => string }
    ).exponerParaHashear();
    expect(plana).not.toContain('lucia');
    expect(plana.length).toBeGreaterThanOrEqual(48);
  });

  it('el correo se normaliza antes de buscar (mayusculas de Google)', async () => {
    const { caso, buscados } = montar({ existente: usuarioDe() });

    await caso.ejecutar({ identidad: identidad(), acceso: ACCESO });

    expect(buscados[0]).toBe('lucia.perez@gmail.com');
  });

  it('paciente existente: NO crea nada y entra con la sesion GOOGLE', async () => {
    const { caso, cuentas, emisor } = montar({ existente: usuarioDe(), conFicha: true });

    const resultado = await caso.ejecutar({ identidad: identidad(), acceso: ACCESO });

    expect(cuentas.crear).not.toHaveBeenCalled();
    expect(resultado).toMatchObject({
      cuentaNueva: false,
      usuario: { rol: RolUsuario.PACIENTE },
    });
    expect(emisor.emitir).toHaveBeenCalledWith(
      expect.objectContaining({ rol: RolUsuario.PACIENTE }),
      { ...ACCESO, metodo: 'GOOGLE', conMfa: false },
    );
  });

  /*
    EL PERSONAL NO ENTRA POR GOOGLE (403). Google no pasa por el segundo factor,
    asi que aceptar a una odontologa por aqui convertiria «controlar su Gmail»
    en «saltarse su MFA». El rechazo no toca la cuenta: ni el contador de
    intentos, ni una sesion, ni un alta.
  */
  it.each([
    RolUsuario.ODONTOLOGO,
    RolUsuario.RECEPCIONISTA,
    RolUsuario.SUPERADMIN,
  ])('cuenta %s existente: 403 sin tocar nada', async (rol) => {
    const { caso, cuentas, emisor, usuarios } = montar({
      existente: usuarioDe({ rol }),
    });

    await expect(
      caso.ejecutar({ identidad: identidad(), acceso: ACCESO }),
    ).rejects.toBeInstanceOf(AccesoFederadoSoloPacientesError);

    expect(cuentas.crear).not.toHaveBeenCalled();
    expect(emisor.emitir).not.toHaveBeenCalled();
    expect(usuarios.actualizarEstadoAutenticacion).not.toHaveBeenCalled();
  });

  it('paciente existente con ficha: no se le pide nada', async () => {
    const { caso } = montar({ existente: usuarioDe(), conFicha: true });

    const resultado = await caso.ejecutar({ identidad: identidad(), acceso: ACCESO });

    expect(resultado).toMatchObject({ tipo: 'SESION', fichaPendiente: false });
  });

  it('correo NO verificado por Google: rechaza y no crea ni emite nada', async () => {
    const { caso, cuentas, emisor } = montar({ existente: null });

    await expect(
      caso.ejecutar({ identidad: identidad({ emailVerificado: false }), acceso: ACCESO }),
    ).rejects.toBeInstanceOf(CorreoFederadoNoVerificadoError);
    expect(cuentas.crear).not.toHaveBeenCalled();
    expect(emisor.emitir).not.toHaveBeenCalled();
  });

  it('un correo con formato invalido es una identidad invalida', async () => {
    const { caso } = montar({ existente: null });

    await expect(
      caso.ejecutar({ identidad: identidad({ email: 'no-es-un-correo' }), acceso: ACCESO }),
    ).rejects.toBeInstanceOf(IdentidadFederadaInvalidaError);
  });

  it('una cuenta desactivada no entra por Google', async () => {
    const { caso, emisor } = montar({ existente: usuarioDe({ activo: false }) });

    await expect(
      caso.ejecutar({ identidad: identidad(), acceso: ACCESO }),
    ).rejects.toBeInstanceOf(CuentaInactivaError);
    expect(emisor.emitir).not.toHaveBeenCalled();
  });

  it('el bloqueo por intentos fallidos tampoco se salta por Google', async () => {
    const { caso } = montar({
      existente: usuarioDe({
        bloqueadoHasta: new Date(AHORA.getTime() + 10 * 60_000),
      }),
    });

    await expect(
      caso.ejecutar({ identidad: identidad(), acceso: ACCESO }),
    ).rejects.toBeInstanceOf(CuentaBloqueadaError);
  });

  it('carrera de dos vueltas: la perdedora entra en la cuenta de la ganadora', async () => {
    const { caso, auditoria } = montar({ existente: null, altaChoca: true });

    const resultado = await caso.ejecutar({ identidad: identidad(), acceso: ACCESO });

    expect(resultado).toMatchObject({ usuario: { id: ID_NUEVO } });
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  /*
    PACIENTE CON MFA: Google es solo el primer factor. No se abre sesion ni se
    reinicia el contador; se devuelve el token intermedio, marcado GOOGLE.
  */
  it('paciente con MFA activo: no abre sesion, pide el codigo', async () => {
    const { caso, emisor, usuarios, tokens } = montar({
      existente: usuarioDe({ mfaActivo: true }),
      conFicha: true,
    });

    const resultado = await caso.ejecutar({ identidad: identidad(), acceso: ACCESO });

    expect(resultado).toEqual({
      tipo: 'MFA_REQUERIDO',
      tokenMfa: 'token-mfa',
      tokenMfaDuracionSegundos: 300,
    });
    expect(tokens.firmarTokenMfa).toHaveBeenCalledWith(expect.any(String), 'GOOGLE');
    expect(emisor.emitir).not.toHaveBeenCalled();
    expect(usuarios.actualizarEstadoAutenticacion).not.toHaveBeenCalled();
  });
});
