import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import type { PerfilDoctorPort } from '../../../../shared/domain/ports/perfil-doctor.port';
import type { PerfilPacientePort } from '../../../../shared/domain/ports/perfil-paciente.port';
import type { Solicitante } from '../../../../shared/domain/solicitante';
import type { CitaRepositoryPort } from '../../domain/ports/cita.repository.port';
import { ListarCitasUseCase } from './listar-citas.use-case';

/**
 * Lo que se prueba aqui es el AISLAMIENTO ENTRE PACIENTES, no la paginacion.
 *
 * Abrir `GET /citas` al rol PACIENTE es la clase de cambio que funciona a la
 * primera y filtra datos en silencio: basta con que el filtro se ANADA en vez de
 * IMPONERSE para que `?pacienteId=<otro>` devuelva la agenda de un tercero. La
 * unica forma de saber que eso no pasa es comprobar con que argumentos se llama
 * al repositorio.
 */
describe('ListarCitasUseCase — alcance por rol', () => {
  const MI_PACIENTE_ID = '11111111-1111-4111-8111-111111111111';
  const OTRO_PACIENTE_ID = '22222222-2222-4222-8222-222222222222';

  /** Captura el filtro con el que se consulta el repositorio. */
  function montar(
    pacienteIdResuelto: string | null,
    doctorIdResuelto: string | null = null,
  ) {
    const llamadas: Record<string, unknown>[] = [];

    const citas: CitaRepositoryPort = {
      listar: (filtro: Record<string, unknown>) => {
        llamadas.push(filtro);
        return Promise.resolve({
          items: [],
          total: 0,
          pagina: 1,
          tamanoPagina: 20,
        });
      },
    } as unknown as CitaRepositoryPort;

    const perfiles: PerfilPacientePort = {
      resolverPacienteIdPorUsuario: () => Promise.resolve(pacienteIdResuelto),
    };

    const perfilesDeDoctor: PerfilDoctorPort = {
      resolverDoctorIdPorUsuario: () => Promise.resolve(doctorIdResuelto),
    };

    return {
      caso: new ListarCitasUseCase(citas, perfiles, perfilesDeDoctor),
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

  it('IMPONE el pacienteId propio y DESCARTA el del query string', async () => {
    const { caso, llamadas } = montar(MI_PACIENTE_ID);

    await caso.ejecutar(
      { ...comandoBase, pacienteId: OTRO_PACIENTE_ID },
      paciente,
    );

    // La comprobacion que importa: el id ajeno no llego al repositorio.
    expect(llamadas[0]?.pacienteId).toBe(MI_PACIENTE_ID);
    expect(llamadas[0]?.pacienteId).not.toBe(OTRO_PACIENTE_ID);
  });

  it('impone el propio tambien cuando no se envia ninguno', async () => {
    const { caso, llamadas } = montar(MI_PACIENTE_ID);

    await caso.ejecutar({ ...comandoBase }, paciente);

    // Sin esto, un paciente sin filtro veria la agenda entera de la clinica.
    expect(llamadas[0]?.pacienteId).toBe(MI_PACIENTE_ID);
  });

  it('respeta el filtro por doctor: acota lo propio, no lo amplia', async () => {
    const { caso, llamadas } = montar(MI_PACIENTE_ID);

    await caso.ejecutar(
      { ...comandoBase, doctorId: 'doctor-x', pacienteId: OTRO_PACIENTE_ID },
      paciente,
    );

    expect(llamadas[0]?.doctorId).toBe('doctor-x');
    expect(llamadas[0]?.pacienteId).toBe(MI_PACIENTE_ID);
  });

  it('un paciente SIN ficha recibe pagina vacia y no consulta el repositorio', async () => {
    const { caso, llamadas } = montar(null);

    const pagina = await caso.ejecutar(
      { ...comandoBase, pacienteId: OTRO_PACIENTE_ID },
      paciente,
    );

    expect(pagina.items).toHaveLength(0);
    expect(pagina.total).toBe(0);
    // No se consulta: sin ficha no hay nada suyo, y consultar con el id ajeno
    // seria exactamente la fuga que este caso de uso existe para impedir.
    expect(llamadas).toHaveLength(0);
  });

  it('el PERSONAL conserva sus filtros intactos', async () => {
    const { caso, llamadas } = montar(MI_PACIENTE_ID);

    await caso.ejecutar(
      { ...comandoBase, pacienteId: OTRO_PACIENTE_ID, doctorId: 'doctor-y' },
      recepcion,
    );

    /*
      La agenda es informacion operativa compartida: recepcion consulta la de
      cualquier paciente. Si este test se volviera rojo significaria que el
      aislamiento del paciente se aplico de mas y rompio el mostrador.
    */
    expect(llamadas[0]?.pacienteId).toBe(OTRO_PACIENTE_ID);
    expect(llamadas[0]?.doctorId).toBe('doctor-y');
  });

  it('no resuelve perfil de paciente para el personal', async () => {
    let consultas = 0;
    const citas = {
      listar: () =>
        Promise.resolve({ items: [], total: 0, pagina: 1, tamanoPagina: 20 }),
    } as unknown as CitaRepositoryPort;
    const perfiles: PerfilPacientePort = {
      resolverPacienteIdPorUsuario: () => {
        consultas += 1;
        return Promise.resolve(MI_PACIENTE_ID);
      },
    };

    await new ListarCitasUseCase(citas, perfiles, {
      resolverDoctorIdPorUsuario: () => Promise.resolve(null),
    }).ejecutar({ ...comandoBase }, recepcion);

    // Una consulta por peticion que nunca se usa es coste puro en la ruta mas
    // transitada del sistema.
    expect(consultas).toBe(0);
  });
});

/*
  AGENDA PROPIA DEL ODONTOLOGO (2026-10-09). Igual que con el paciente, lo que
  importa es con que filtro llega la consulta al repositorio: el `doctorId` que
  viaja al WHERE tiene que ser el del token, nunca el del query string.
*/
describe('ListarCitasUseCase — el odontologo ve solo su agenda', () => {
  const MI_DOCTOR_ID = '44444444-4444-4444-8444-444444444444';
  const DOCTOR_COLEGA = '77777777-7777-4777-8777-777777777777';
  const PACIENTE_X = '11111111-1111-4111-8111-111111111111';
  const odontologo: Solicitante = {
    usuarioId: 'cuenta-del-odontologo',
    rol: RolUsuario.ODONTOLOGO,
  };

  function montar(doctorIdResuelto: string | null) {
    const llamadas: Record<string, unknown>[] = [];
    const citas = {
      listar: (filtro: Record<string, unknown>) => {
        llamadas.push(filtro);
        return Promise.resolve({
          items: [],
          total: 0,
          pagina: 1,
          tamanoPagina: 20,
        });
      },
    } as unknown as CitaRepositoryPort;

    return {
      caso: new ListarCitasUseCase(
        citas,
        { resolverPacienteIdPorUsuario: () => Promise.resolve(null) },
        { resolverDoctorIdPorUsuario: () => Promise.resolve(doctorIdResuelto) },
      ),
      llamadas,
    };
  }

  it('IMPONE su doctorId aunque no envie ninguno', async () => {
    const { caso, llamadas } = montar(MI_DOCTOR_ID);

    await caso.ejecutar({ pagina: 1, tamanoPagina: 20 }, odontologo);

    expect(llamadas[0]?.doctorId).toBe(MI_DOCTOR_ID);
  });

  it('DESCARTA ?doctorId=<colega>: no amplia, se ignora', async () => {
    const { caso, llamadas } = montar(MI_DOCTOR_ID);

    await caso.ejecutar(
      { pagina: 1, tamanoPagina: 20, doctorId: DOCTOR_COLEGA },
      odontologo,
    );

    expect(llamadas[0]?.doctorId).toBe(MI_DOCTOR_ID);
    expect(llamadas[0]?.doctorId).not.toBe(DOCTOR_COLEGA);
  });

  it('respeta ?pacienteId: acota dentro de lo propio', async () => {
    const { caso, llamadas } = montar(MI_DOCTOR_ID);

    await caso.ejecutar(
      { pagina: 1, tamanoPagina: 20, pacienteId: PACIENTE_X },
      odontologo,
    );

    expect(llamadas[0]).toMatchObject({
      doctorId: MI_DOCTOR_ID,
      pacienteId: PACIENTE_X,
    });
  });

  it('SIN perfil de doctor: pagina vacia y el repositorio no se consulta', async () => {
    const { caso, llamadas } = montar(null);

    const pagina = await caso.ejecutar(
      { pagina: 1, tamanoPagina: 20, doctorId: DOCTOR_COLEGA },
      odontologo,
    );

    expect(pagina.total).toBe(0);
    expect(llamadas).toHaveLength(0);
  });
});
