import { Email } from '../value-objects/email.vo';
import { RolUsuario, Usuario } from './usuario.entity';

/**
 * Operaciones administrativas de la entidad Usuario.
 *
 * Lo que importa no es que "cambien un campo", sino que:
 *   - sean inmutables (el original no cambia: el caso de uso audita el antes),
 *   - toquen SOLO su campo (cambiar el rol no reactiva ni cambia la credencial),
 *   - y que restablecer la contrasena levante el bloqueo, que es su razon de ser.
 */
describe('Usuario — operaciones administrativas', () => {
  const BLOQUEO = new Date('2026-10-03T12:15:00.000Z');

  const original = (): Usuario =>
    new Usuario({
      id: '11111111-1111-4111-8111-111111111111',
      email: Email.crear('recepcion@duodent.test'),
      passwordHash: '$argon2id$hash-anterior',
      rol: RolUsuario.RECEPCIONISTA,
      activo: true,
      mfaActivo: false,
      intentosFallidos: 5,
      bloqueadoHasta: BLOQUEO,
    });

  it('cambiarRol devuelve otra instancia con el rol nuevo y deja intacto el resto', () => {
    const antes = original();
    const despues = antes.cambiarRol(RolUsuario.ODONTOLOGO);

    expect(despues).not.toBe(antes);
    expect(antes.rol).toBe(RolUsuario.RECEPCIONISTA);
    expect(despues.rol).toBe(RolUsuario.ODONTOLOGO);
    expect(despues.activo).toBe(true);
    expect(despues.passwordHash).toBe('$argon2id$hash-anterior');
    expect(despues.bloqueadoHasta).toBe(BLOQUEO);
  });

  it('desactivar impide autenticarse y no toca el rol', () => {
    const despues = original().desactivar();

    expect(despues.activo).toBe(false);
    expect(despues.rol).toBe(RolUsuario.RECEPCIONISTA);
    expect(() => despues.asegurarPuedeAutenticarse(BLOQUEO)).toThrow();
  });

  it('reactivar vuelve a activar pero NO levanta un bloqueo temporal vigente', () => {
    const despues = original().desactivar().reactivar();

    expect(despues.activo).toBe(true);
    expect(despues.bloqueadoHasta).toBe(BLOQUEO);
    expect(despues.intentosFallidos).toBe(5);
  });

  it('restablecerPassword cambia el hash, pone el contador a cero y levanta el bloqueo', () => {
    const antes = original();
    const despues = antes.restablecerPassword('$argon2id$hash-nuevo');

    expect(despues.passwordHash).toBe('$argon2id$hash-nuevo');
    expect(despues.intentosFallidos).toBe(0);
    expect(despues.bloqueadoHasta).toBeNull();
    expect(despues.rol).toBe(RolUsuario.RECEPCIONISTA);
    // El original conserva la credencial anterior: es inmutable.
    expect(antes.passwordHash).toBe('$argon2id$hash-anterior');
    expect(antes.bloqueadoHasta).toBe(BLOQUEO);
  });

  it('tras restablecer la contrasena la cuenta activa puede autenticarse aunque estuviera bloqueada', () => {
    const despues = original().restablecerPassword('$argon2id$hash-nuevo');

    expect(() => despues.asegurarPuedeAutenticarse(BLOQUEO)).not.toThrow();
  });
});
