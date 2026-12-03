import { Solicitante } from '../../../../shared/domain/solicitante';
import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import type { PerfilDoctorPort } from '../../../../shared/domain/ports/perfil-doctor.port';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { FichaClinica } from '../../domain/entities/ficha-clinica.entity';
import { OdontogramaPieza } from '../../domain/entities/odontograma-pieza.entity';
import {
  DoctorSinPerfilError,
  FirmaClinicaNoPermitidaError,
  NumeroPiezaFdiInvalidoError,
} from '../../domain/errors/fichas-clinicas.errors';
import type {
  DatosPiezaDeFichaNueva,
  FichaClinicaRepositoryPort,
  FichaConPiezas,
} from '../../domain/ports/ficha-clinica.repository.port';
import { DatosNuevaFichaClinica } from '../../domain/entities/ficha-clinica.entity';
import { EstadoPieza } from '../../domain/value-objects/estado-pieza.vo';
import { NumeroPieza } from '../../domain/value-objects/numero-pieza.vo';
import { ConfirmarDocumentacionClinicaUseCase } from './confirmar-documentacion-clinica.use-case';

/**
 * Lo que se prueba aqui es la otra mitad de la regla de oro: que escribir exija
 * una confirmacion humana, que lo confirmado se vuelva a validar —porque pudo
 * editarse— y que la escritura sea ATOMICA, que en un ledger append-only no es
 * un detalle de implementacion sino la diferencia entre una correccion y una
 * ficha huerfana permanente.
 */
describe('ConfirmarDocumentacionClinicaUseCase', () => {
  const DOCTOR_ID = '22222222-2222-4222-8222-222222222222';
  const PACIENTE_ID = '33333333-3333-4333-8333-333333333333';
  const FICHA_ID = '44444444-4444-4444-8444-444444444444';

  const ODONTOLOGO: Solicitante = {
    usuarioId: '11111111-1111-4111-8111-111111111111',
    rol: RolUsuario.ODONTOLOGO,
  };

  let recibido:
    | {
        datos: DatosNuevaFichaClinica;
        piezas: readonly DatosPiezaDeFichaNueva[];
      }
    | undefined;
  let llamadasSueltas: string[];

  /**
   * Doble del repositorio que registra COMO se escribio, no solo que se
   * escribio: la atomicidad es parte del contrato del puerto.
   */
  function repositorio(): FichaClinicaRepositoryPort {
    const noUsado = (nombre: string) => () => {
      llamadasSueltas.push(nombre);
      return Promise.reject(new Error(`no deberia llamarse: ${nombre}`));
    };

    return {
      crear: noUsado('crear') as FichaClinicaRepositoryPort['crear'],
      agregarPieza: noUsado(
        'agregarPieza',
      ) as FichaClinicaRepositoryPort['agregarPieza'],
      buscarPorId: () => Promise.resolve(null),
      listarHistorial: noUsado(
        'listarHistorial',
      ) as FichaClinicaRepositoryPort['listarHistorial'],
      odontogramaVigente: () => Promise.resolve([]),
      crearConPiezas: (datos, piezas): Promise<FichaConPiezas> => {
        recibido = { datos, piezas };

        return Promise.resolve({
          ficha: FichaClinica.reconstituir({
            id: FICHA_ID,
            pacienteId: datos.pacienteId,
            doctorId: datos.doctorId,
            citaId: datos.citaId,
            diagnostico: datos.diagnostico,
            notas: datos.notas,
            creadoEn: new Date('2026-09-19T10:00:00.000Z'),
          }),
          piezas: piezas.map((pieza, indice) =>
            OdontogramaPieza.reconstituir({
              id: `5555555${indice}-5555-4555-8555-555555555555`,
              fichaClinicaId: FICHA_ID,
              numeroPieza: pieza.numeroPieza,
              estado: pieza.estado,
              observacion: pieza.observacion,
              registradoEn: new Date('2026-09-19T10:00:00.000Z'),
            }),
          ),
        });
      },
    };
  }

  const perfiles = (doctorId: string | null): PerfilDoctorPort => ({
    resolverDoctorIdPorUsuario: () => Promise.resolve(doctorId),
  });

  function caso(doctorId: string | null = DOCTOR_ID) {
    return new ConfirmarDocumentacionClinicaUseCase(
      repositorio(),
      perfiles(doctorId),
    );
  }

  const COMANDO = {
    pacienteId: PACIENTE_ID,
    citaId: null,
    diagnostico: 'Caries oclusal en la 26.',
    notas: 'Se indica obturacion en la proxima sesion.',
    hallazgos: [
      {
        numeroPieza: 26,
        estado: EstadoPieza.CARIES,
        observacion: 'cara distal',
      },
    ],
  };

  beforeEach(() => {
    recibido = undefined;
    llamadasSueltas = [];
  });

  it('escribe la ficha y sus piezas en UNA sola operacion atomica', async () => {
    const resultado = await caso().ejecutar(COMANDO, ODONTOLOGO);

    expect(recibido).toBeDefined();
    /*
      Que `crear` y `agregarPieza` NO se toquen es el punto: encadenarlos dejaria
      una ventana en la que la ficha existe sin sus hallazgos, y en un ledger
      append-only esa fila no se puede ni completar ni retirar.
    */
    expect(llamadasSueltas).toEqual([]);
    expect(resultado.ficha.id).toBe(FICHA_ID);
    expect(resultado.piezas).toHaveLength(1);
    expect(resultado.piezas[0].fichaClinicaId).toBe(FICHA_ID);
  });

  it('el doctor firmante sale del token, nunca del comando', async () => {
    await caso().ejecutar(COMANDO, ODONTOLOGO);

    // Si viajara en el cuerpo, cualquiera con permiso de escritura podria
    // atribuir un acto clinico a un colega que nunca vio al paciente.
    expect(recibido?.datos.doctorId).toBe(DOCTOR_ID);
    expect(COMANDO).not.toHaveProperty('doctorId');
  });

  it('convierte los enteros confirmados en value objects del dominio', async () => {
    await caso().ejecutar(COMANDO, ODONTOLOGO);

    const pieza = recibido?.piezas[0];

    expect(pieza?.numeroPieza).toBeInstanceOf(NumeroPieza);
    expect(pieza?.numeroPieza.valor).toBe(26);
    expect(pieza?.estado).toBe(EstadoPieza.CARIES);
  });

  describe('lo confirmado se revalida: pudo editarse', () => {
    it('LANZA, en vez de descartar, ante una pieza fuera de FDI', async () => {
      /*
        Asimetria deliberada con la extraccion. Alli el autor era un modelo y
        perder un hallazgo era preferible a abortar; aqui el autor es una persona
        que puede corregir la peticion, y descartarle una pieza en silencio le
        guardaria una ficha distinta de la que creyo firmar — para siempre.
      */
      await expect(
        caso().ejecutar(
          {
            ...COMANDO,
            hallazgos: [
              { numeroPieza: 29, estado: EstadoPieza.CARIES, observacion: null },
            ],
          },
          ODONTOLOGO,
        ),
      ).rejects.toThrow(NumeroPiezaFdiInvalidoError);
    });

    it('no escribe nada si una sola pieza es invalida', async () => {
      await expect(
        caso().ejecutar(
          {
            ...COMANDO,
            hallazgos: [
              { numeroPieza: 26, estado: EstadoPieza.CARIES, observacion: null },
              { numeroPieza: 40, estado: EstadoPieza.SANA, observacion: null },
            ],
          },
          ODONTOLOGO,
        ),
      ).rejects.toThrow(NumeroPiezaFdiInvalidoError);

      // Validar TODO antes de escribir: una ficha con solo la mitad de los
      // hallazgos no se podria completar despues.
      expect(recibido).toBeUndefined();
    });
  });

  describe('contenido de la ficha', () => {
    it('rechaza una ficha sin diagnostico ni notas', async () => {
      await expect(
        caso().ejecutar(
          { ...COMANDO, diagnostico: null, notas: null },
          ODONTOLOGO,
        ),
      ).rejects.toThrow(ValorInvalidoError);

      expect(recibido).toBeUndefined();
    });

    it('trata un texto de solo espacios como vacio', async () => {
      await expect(
        caso().ejecutar(
          { ...COMANDO, diagnostico: '   ', notas: '\n\t ' },
          ODONTOLOGO,
        ),
      ).rejects.toThrow(ValorInvalidoError);
    });

    it('normaliza a null el texto en blanco que si acompana a otro con contenido', async () => {
      await caso().ejecutar(
        { ...COMANDO, diagnostico: '   ', notas: 'Control sin novedades.' },
        ODONTOLOGO,
      );

      // null en la columna, no un sobre cifrado que al descifrarse no dice nada.
      expect(recibido?.datos.diagnostico).toBeNull();
      expect(recibido?.datos.notas).toBe('Control sin novedades.');
    });

    it('acepta una consulta sin hallazgos por pieza', async () => {
      const resultado = await caso().ejecutar(
        { ...COMANDO, hallazgos: [] },
        ODONTOLOGO,
      );

      // Una revision sin novedades o un control postoperatorio son actos
      // clinicos legitimos.
      expect(resultado.piezas).toHaveLength(0);
      expect(recibido?.piezas).toEqual([]);
    });
  });

  describe('la ficha es SUCESORA, no una correccion', () => {
    it('no consulta ni referencia ninguna ficha anterior', async () => {
      await caso().ejecutar(COMANDO, ODONTOLOGO);

      /*
        No hay `fichaOrigenId` ni nada equivalente. `trg_bloquear_mutacion_fichas`
        rechaza cualquier UPDATE, asi que corregir es anadir: el odontograma
        vigente toma la ultima anotacion de cada pieza y el historial conserva
        ambas.
      */
      expect(recibido?.datos).not.toHaveProperty('fichaOrigenId');
      expect(recibido?.datos).not.toHaveProperty('id');
      expect(recibido?.datos).not.toHaveProperty('creadoEn');
    });
  });

  describe('autorizacion', () => {
    it.each([
      ['SUPERADMIN', RolUsuario.SUPERADMIN],
      ['RECEPCIONISTA', RolUsuario.RECEPCIONISTA],
      ['PACIENTE', RolUsuario.PACIENTE],
    ])('%s no puede confirmar: no firma actos clinicos', async (_, rol) => {
      await expect(
        caso().ejecutar(COMANDO, { usuarioId: ODONTOLOGO.usuarioId, rol }),
      ).rejects.toThrow(FirmaClinicaNoPermitidaError);

      expect(recibido).toBeUndefined();
    });

    it('un odontologo sin perfil de doctor no escribe', async () => {
      // Distincion ROL / PERFIL: la cuenta tiene el rol pero no tiene fila en
      // `doctores`, asi que no hay a quien atribuir el acto.
      await expect(caso(null).ejecutar(COMANDO, ODONTOLOGO)).rejects.toThrow(
        DoctorSinPerfilError,
      );

      expect(recibido).toBeUndefined();
    });
  });

  it('no depende del modelo: no recibe el puerto del LLM', () => {
    const instancia = caso();

    /*
      Simetrico a la prueba del extractor. Este caso de uso no puede llamar al
      proveedor, asi que un 503 del modelo no impide confirmar, y confirmar sin
      haber extraido nunca es una via legitima.
    */
    for (const dependencia of Object.values(
      instancia as unknown as Record<string, unknown>,
    )) {
      expect(dependencia).not.toHaveProperty('completarEstructurado');
    }
  });
});
