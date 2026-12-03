import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import type { PerfilPacientePort } from '../../../../shared/domain/ports/perfil-paciente.port';
import type { Solicitante } from '../../../../shared/domain/solicitante';
import { PresupuestoNoEncontradoError } from '../../domain/errors/presupuestos.errors';
import type { PresupuestoRepositoryPort } from '../../domain/ports/presupuesto.repository.port';
import { ListarPresupuestosUseCase } from './listar-presupuestos.use-case';

/**
 * Mismo criterio que el spec de citas: lo que se prueba es el aislamiento.
 *
 * Aqui el dato en juego son las ofertas economicas hechas a una persona. Un
 * filtro que se anada en vez de imponerse dejaria leer cuanto se le cobro a
 * cualquier otro paciente cambiando un parametro de la URL.
 */
describe('ListarPresupuestosUseCase — alcance por rol', () => {
  const MI_PACIENTE_ID = '33333333-3333-4333-8333-333333333333';
  const OTRO_PACIENTE_ID = '44444444-4444-4444-8444-444444444444';

  function montar(pacienteIdResuelto: string | null) {
    const llamadas: Record<string, unknown>[] = [];

    const presupuestos: PresupuestoRepositoryPort = {
      listar: (filtro: Record<string, unknown>) => {
        llamadas.push(filtro);
        return Promise.resolve({
          items: [],
          total: 0,
          pagina: 1,
          tamanoPagina: 20,
        });
      },
    } as unknown as PresupuestoRepositoryPort;

    const perfiles: PerfilPacientePort = {
      resolverPacienteIdPorUsuario: () => Promise.resolve(pacienteIdResuelto),
    };

    return {
      caso: new ListarPresupuestosUseCase(presupuestos, perfiles),
      llamadas,
    };
  }

  const comandoBase = { pagina: 1, tamanoPagina: 20 };

  const paciente: Solicitante = {
    usuarioId: 'cuenta-del-paciente',
    rol: RolUsuario.PACIENTE,
  };
  const recepcion: Solicitante = {
    usuarioId: 'cuenta-de-recepcion',
    rol: RolUsuario.RECEPCIONISTA,
  };
  const odontologo: Solicitante = {
    usuarioId: 'cuenta-del-doctor',
    rol: RolUsuario.ODONTOLOGO,
  };

  it('IMPONE el pacienteId propio y DESCARTA el del query string', async () => {
    const { caso, llamadas } = montar(MI_PACIENTE_ID);

    await caso.ejecutar(
      { ...comandoBase, pacienteId: OTRO_PACIENTE_ID },
      paciente,
    );

    expect(llamadas[0]?.pacienteId).toBe(MI_PACIENTE_ID);
    expect(llamadas[0]?.pacienteId).not.toBe(OTRO_PACIENTE_ID);
  });

  it('impone el propio tambien cuando no se envia ninguno', async () => {
    const { caso, llamadas } = montar(MI_PACIENTE_ID);

    await caso.ejecutar({ ...comandoBase }, paciente);

    expect(llamadas[0]?.pacienteId).toBe(MI_PACIENTE_ID);
  });

  it('un paciente SIN ficha recibe pagina vacia y no consulta el repositorio', async () => {
    const { caso, llamadas } = montar(null);

    const pagina = await caso.ejecutar(
      { ...comandoBase, pacienteId: OTRO_PACIENTE_ID },
      paciente,
    );

    expect(pagina.items).toHaveLength(0);
    expect(llamadas).toHaveLength(0);
  });

  it('el personal comercial conserva sus filtros intactos', async () => {
    const { caso, llamadas } = montar(MI_PACIENTE_ID);

    await caso.ejecutar(
      { ...comandoBase, pacienteId: OTRO_PACIENTE_ID },
      recepcion,
    );

    expect(llamadas[0]?.pacienteId).toBe(OTRO_PACIENTE_ID);
  });

  it('el odontologo sigue teniendo acceso comercial', async () => {
    const { caso, llamadas } = montar(MI_PACIENTE_ID);

    await caso.ejecutar(
      { ...comandoBase, pacienteId: OTRO_PACIENTE_ID },
      odontologo,
    );

    expect(llamadas[0]?.pacienteId).toBe(OTRO_PACIENTE_ID);
  });

  it('un rol sin acceso comercial ni ficha propia sigue siendo rechazado', async () => {
    /*
      La apertura al paciente NO debe convertirse en una apertura general. Se
      comprueba con un rol que no es ni comercial ni paciente — hoy no existe
      ninguno asi en el enum, asi que se fuerza: el dia que se anada un rol
      nuevo, este test dira si se colo por la puerta que abrio el paciente.
    */
    const { caso } = montar(MI_PACIENTE_ID);
    const desconocido = {
      usuarioId: 'cuenta-x',
      rol: 'AUDITOR' as unknown as RolUsuario,
    };

    await expect(
      caso.ejecutar({ ...comandoBase }, desconocido),
    ).rejects.toThrow(PresupuestoNoEncontradoError);
  });
});
