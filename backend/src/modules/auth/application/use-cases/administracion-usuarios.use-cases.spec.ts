import { PaginaDe } from '../../../../shared/domain/pagina';
import {
  AccionAuditada,
  type AuditoriaPort,
  type EventoAuditable,
} from '../../../../shared/domain/ports/auditoria.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario, Usuario } from '../../domain/entities/usuario.entity';
import { ValorInvalidoError } from '../../domain/errors/auth.errors';
import {
  CorreoYaRegistradoError,
  OperacionSobreCuentaPropiaError,
  UltimoSuperadminError,
  UsuarioNoEncontradoError,
} from '../../domain/errors/usuarios.errors';
import type {
  AdministracionUsuariosRepositoryPort,
  CriteriosListadoUsuarios,
  DatosNuevaCuenta,
} from '../../domain/ports/administracion-usuarios.repository.port';
import type { PasswordHasherPort } from '../../domain/ports/password-hasher.port';
import { Email } from '../../domain/value-objects/email.vo';
import { CambiarEstadoUsuarioUseCase } from './cambiar-estado-usuario.use-case';
import { CambiarRolUsuarioUseCase } from './cambiar-rol-usuario.use-case';
import { CrearUsuarioUseCase } from './crear-usuario.use-case';
import { ListarUsuariosUseCase } from './listar-usuarios.use-case';
import { ObtenerUsuarioUseCase } from './obtener-usuario.use-case';
import { RestablecerPasswordUsuarioUseCase } from './restablecer-password-usuario.use-case';

/**
 * Casos de uso de la administracion de cuentas.
 *
 * El foco son las reglas de seguridad, no el CRUD:
 *   1. Ningun SUPERADMIN modifica su propia cuenta.
 *   2. La auditoria registra el hecho consumado, con el rol anterior y el nuevo,
 *      y NUNCA la contrasena ni su hash.
 *   3. Un error del repositorio (ultimo SUPERADMIN, correo repetido) llega
 *      intacto y no deja auditoria detras.
 *   4. Las operaciones idempotentes no escriben ni auditan.
 *
 * La garantia "queda un SUPERADMIN" y la revocacion de sesiones viven en el
 * repositorio (transaccion con bloqueo): las cubre usuarios.e2e-spec.ts contra
 * PostgreSQL real, que es donde se pueden comprobar.
 */
describe('Administracion de cuentas — casos de uso', () => {
  const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const OTRA_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const ADMIN: Solicitante = {
    usuarioId: ADMIN_ID,
    rol: RolUsuario.SUPERADMIN,
  };
  const PASSWORD_VALIDA = 'una-frase-larga-y-segura';
  const HASH_NUEVO = '$argon2id$v=19$hash-nuevo';

  const cuenta = (
    parcial: Partial<{ id: string; rol: RolUsuario; activo: boolean }> = {},
  ): Usuario =>
    new Usuario({
      id: parcial.id ?? OTRA_ID,
      email: Email.crear('persona@duodent.test'),
      passwordHash: '$argon2id$v=19$hash-anterior',
      rol: parcial.rol ?? RolUsuario.RECEPCIONISTA,
      activo: parcial.activo ?? true,
      mfaActivo: false,
      intentosFallidos: 3,
      bloqueadoHasta: new Date('2099-01-01T00:00:00.000Z'),
    });

  function montar(
    opciones: {
      existente?: Usuario | null;
      guardarLanza?: Error;
      crearLanza?: Error;
    } = {},
  ) {
    const guardados: Usuario[] = [];
    const creados: DatosNuevaCuenta[] = [];
    const listados: CriteriosListadoUsuarios[] = [];
    const auditados: EventoAuditable[] = [];

    const repositorio: AdministracionUsuariosRepositoryPort = {
      crear: (datos) => {
        if (opciones.crearLanza !== undefined) {
          return Promise.reject(opciones.crearLanza);
        }
        creados.push(datos);
        return Promise.resolve(cuenta({ rol: datos.rol }));
      },
      buscarPorId: () =>
        Promise.resolve(
          opciones.existente === undefined ? cuenta() : opciones.existente,
        ),
      listar: (criterios): Promise<PaginaDe<Usuario>> => {
        listados.push(criterios);
        return Promise.resolve({
          items: [],
          total: 0,
          pagina: criterios.pagina,
          tamanoPagina: criterios.tamanoPagina,
        });
      },
      guardarCambioAdministrativo: (usuario) => {
        if (opciones.guardarLanza !== undefined) {
          return Promise.reject(opciones.guardarLanza);
        }
        guardados.push(usuario);
        return Promise.resolve();
      },
    };

    const hasher: PasswordHasherPort = {
      hashear: () => Promise.resolve(HASH_NUEVO),
      verificar: () => Promise.resolve(true),
      necesitaRehash: () => false,
    };

    const auditoria: AuditoriaPort = {
      registrar: (evento) => {
        auditados.push(evento);
      },
      vaciarPendientes: () => Promise.resolve(),
    };

    return {
      guardados,
      creados,
      listados,
      auditados,
      crear: new CrearUsuarioUseCase(repositorio, hasher, auditoria),
      listar: new ListarUsuariosUseCase(repositorio),
      obtener: new ObtenerUsuarioUseCase(repositorio),
      cambiarRol: new CambiarRolUsuarioUseCase(repositorio, auditoria),
      cambiarEstado: new CambiarEstadoUsuarioUseCase(repositorio, auditoria),
      restablecer: new RestablecerPasswordUsuarioUseCase(
        repositorio,
        hasher,
        auditoria,
      ),
    };
  }

  /** Ninguna fila de auditoria puede contener la contrasena ni un hash. */
  const sinSecretos = (eventos: EventoAuditable[]): void => {
    const serializado = JSON.stringify(eventos);
    expect(serializado).not.toContain(PASSWORD_VALIDA);
    expect(serializado).not.toContain('$argon2id');
  };

  describe('la propia cuenta es intocable', () => {
    it.each([
      [
        'cambiar el rol',
        (m: ReturnType<typeof montar>) =>
          m.cambiarRol.ejecutar(ADMIN_ID, RolUsuario.PACIENTE, ADMIN),
      ],
      [
        'desactivarse',
        (m: ReturnType<typeof montar>) =>
          m.cambiarEstado.ejecutar(ADMIN_ID, false, ADMIN),
      ],
      [
        'cambiarse la contrasena',
        (m: ReturnType<typeof montar>) =>
          m.restablecer.ejecutar(ADMIN_ID, PASSWORD_VALIDA, ADMIN),
      ],
    ])('un SUPERADMIN no puede %s', async (_accion, operar) => {
      const m = montar({
        existente: cuenta({ id: ADMIN_ID, rol: RolUsuario.SUPERADMIN }),
      });

      await expect(operar(m)).rejects.toBeInstanceOf(
        OperacionSobreCuentaPropiaError,
      );
      expect(m.guardados).toHaveLength(0);
      expect(m.auditados).toHaveLength(0);
    });
  });

  describe('CrearUsuarioUseCase', () => {
    it('crea la cuenta con el hash, nunca con la contrasena, y lo audita sin secretos ni correo', async () => {
      const m = montar();

      const creada = await m.crear.ejecutar(
        {
          email: 'Nueva@Duodent.test',
          rol: RolUsuario.ODONTOLOGO,
          password: PASSWORD_VALIDA,
        },
        ADMIN,
      );

      expect(m.creados[0].passwordHash).toBe(HASH_NUEVO);
      expect(m.creados[0].email.valor).toBe('nueva@duodent.test');
      expect(m.auditados).toEqual([
        expect.objectContaining({
          accion: AccionAuditada.USUARIO_CREADO,
          usuarioId: ADMIN_ID,
          recursoAfectado: `usuarios/${creada.id}`,
          metadata: { rol: RolUsuario.ODONTOLOGO },
        }),
      ]);
      expect(JSON.stringify(m.auditados)).not.toContain('nueva@duodent.test');
      sinSecretos(m.auditados);
    });

    it('rechaza una contrasena corta antes de llegar al repositorio', async () => {
      const m = montar();

      await expect(
        m.crear.ejecutar(
          {
            email: 'x@duodent.test',
            rol: RolUsuario.PACIENTE,
            password: 'corta',
          },
          ADMIN,
        ),
      ).rejects.toBeInstanceOf(ValorInvalidoError);
      expect(m.creados).toHaveLength(0);
    });

    it('un correo repetido llega como CorreoYaRegistradoError y no deja auditoria', async () => {
      const m = montar({ crearLanza: new CorreoYaRegistradoError() });

      await expect(
        m.crear.ejecutar(
          {
            email: 'x@duodent.test',
            rol: RolUsuario.PACIENTE,
            password: PASSWORD_VALIDA,
          },
          ADMIN,
        ),
      ).rejects.toBeInstanceOf(CorreoYaRegistradoError);
      expect(m.auditados).toHaveLength(0);
    });
  });

  describe('CambiarRolUsuarioUseCase', () => {
    it('guarda el rol nuevo y audita el anterior y el nuevo', async () => {
      const m = montar();

      const cambiada = await m.cambiarRol.ejecutar(
        OTRA_ID,
        RolUsuario.ODONTOLOGO,
        ADMIN,
      );

      expect(cambiada.rol).toBe(RolUsuario.ODONTOLOGO);
      expect(m.guardados[0].rol).toBe(RolUsuario.ODONTOLOGO);
      expect(m.auditados[0]).toMatchObject({
        accion: AccionAuditada.USUARIO_ROL_CAMBIADO,
        recursoAfectado: `usuarios/${OTRA_ID}`,
        metadata: {
          rolAnterior: RolUsuario.RECEPCIONISTA,
          rolNuevo: RolUsuario.ODONTOLOGO,
        },
      });
    });

    it('pedir el rol que ya tiene no escribe ni audita', async () => {
      const m = montar();

      await m.cambiarRol.ejecutar(OTRA_ID, RolUsuario.RECEPCIONISTA, ADMIN);

      expect(m.guardados).toHaveLength(0);
      expect(m.auditados).toHaveLength(0);
    });

    it('si el repositorio protege al ultimo SUPERADMIN, el error llega intacto y no se audita', async () => {
      const m = montar({
        existente: cuenta({ rol: RolUsuario.SUPERADMIN }),
        guardarLanza: new UltimoSuperadminError(),
      });

      await expect(
        m.cambiarRol.ejecutar(OTRA_ID, RolUsuario.PACIENTE, ADMIN),
      ).rejects.toBeInstanceOf(UltimoSuperadminError);
      expect(m.auditados).toHaveLength(0);
    });

    it('una cuenta inexistente es 404', async () => {
      const m = montar({ existente: null });

      await expect(
        m.cambiarRol.ejecutar(OTRA_ID, RolUsuario.PACIENTE, ADMIN),
      ).rejects.toBeInstanceOf(UsuarioNoEncontradoError);
    });
  });

  describe('CambiarEstadoUsuarioUseCase', () => {
    it('desactivar guarda la cuenta inactiva y audita USUARIO_DESACTIVADO', async () => {
      const m = montar();

      await m.cambiarEstado.ejecutar(OTRA_ID, false, ADMIN);

      expect(m.guardados[0].activo).toBe(false);
      expect(m.auditados[0].accion).toBe(AccionAuditada.USUARIO_DESACTIVADO);
    });

    it('reactivar audita USUARIO_REACTIVADO', async () => {
      const m = montar({ existente: cuenta({ activo: false }) });

      await m.cambiarEstado.ejecutar(OTRA_ID, true, ADMIN);

      expect(m.guardados[0].activo).toBe(true);
      expect(m.auditados[0].accion).toBe(AccionAuditada.USUARIO_REACTIVADO);
    });

    it('pedir el estado que ya tiene no escribe ni audita', async () => {
      const m = montar();

      await m.cambiarEstado.ejecutar(OTRA_ID, true, ADMIN);

      expect(m.guardados).toHaveLength(0);
      expect(m.auditados).toHaveLength(0);
    });
  });

  describe('RestablecerPasswordUsuarioUseCase', () => {
    it('guarda el hash nuevo, levanta el bloqueo y audita sin secretos', async () => {
      const m = montar();

      await m.restablecer.ejecutar(OTRA_ID, PASSWORD_VALIDA, ADMIN);

      expect(m.guardados[0].passwordHash).toBe(HASH_NUEVO);
      expect(m.guardados[0].bloqueadoHasta).toBeNull();
      expect(m.guardados[0].intentosFallidos).toBe(0);
      expect(m.auditados[0].accion).toBe(
        AccionAuditada.USUARIO_PASSWORD_RESTABLECIDA,
      );
      sinSecretos(m.auditados);
    });

    it('rechaza una contrasena que no cumple la politica sin tocar la cuenta', async () => {
      const m = montar();

      await expect(
        m.restablecer.ejecutar(OTRA_ID, 'corta', ADMIN),
      ).rejects.toBeInstanceOf(ValorInvalidoError);
      expect(m.guardados).toHaveLength(0);
    });
  });

  describe('Listar y obtener', () => {
    it('acota el tamano de pagina al maximo y descarta un texto vacio', async () => {
      const m = montar();

      await m.listar.ejecutar({
        pagina: 0,
        tamanoPagina: 100_000,
        texto: '   ',
      });

      expect(m.listados[0]).toMatchObject({
        pagina: 1,
        tamanoPagina: 100,
        texto: undefined,
      });
    });

    it('obtener una cuenta inexistente es 404', async () => {
      const m = montar({ existente: null });

      await expect(m.obtener.ejecutar(OTRA_ID)).rejects.toBeInstanceOf(
        UsuarioNoEncontradoError,
      );
    });
  });
});
