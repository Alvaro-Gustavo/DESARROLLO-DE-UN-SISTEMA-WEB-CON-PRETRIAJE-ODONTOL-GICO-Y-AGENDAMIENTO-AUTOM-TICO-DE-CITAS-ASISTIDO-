import type { EventEmitter2 } from '@nestjs/event-emitter';

import { TipoDeAviso } from '../../../shared/domain/ports/notificador.port';
import { EVENTO_NOTIFICACION_CREADA } from '../domain/aviso-en-vivo';
import type {
  BandejaDeAvisosPort,
  NuevoAviso,
} from '../domain/ports/bandeja-de-avisos.port';
import type { ContextoDeAviso } from '../domain/ports/contexto-de-aviso.port';
import { AvisosEnAppService, redactarAvisos } from './avisos-en-app.service';

/*
  LA CAMPANITA PERSISTENTE.

    1. QUIEN se entera de cada hecho (tabla de `redactarAvisos`).
    2. Que el aviso «a recepcion» se reparte: una fila por recepcionista activa.
    3. Que se GUARDA antes de emitirse por SSE: es lo que arregla los avisos
       que se perdian si nadie tenia la pantalla abierta.
*/

const CONTEXTO: ContextoDeAviso = {
  responsableId: 'paciente-u1',
  pacienteNombre: 'Ana Rojas',
  tratamiento: 'Limpieza',
  inicio: new Date('2026-10-20T15:00:00.000Z'),
};

const destinatarios = (tipo: TipoDeAviso, actorRol?: string) =>
  redactarAvisos({ tipo, citaId: 'c1', actorRol }, CONTEXTO).map((r) => r.para);

describe('redactarAvisos: quien se entera de que', () => {
  it.each([
    [TipoDeAviso.RESERVA_REGISTRADA, ['RECEPCION', 'PACIENTE']],
    [TipoDeAviso.PAGO_DECLARADO, ['RECEPCION']],
    [TipoDeAviso.PAGO_CONFIRMADO, ['PACIENTE']],
    [TipoDeAviso.REPROGRAMACION_SOLICITADA, ['RECEPCION']],
    [TipoDeAviso.REPROGRAMACION_APLICADA, ['PACIENTE']],
    [TipoDeAviso.REPROGRAMACION_RECHAZADA, ['PACIENTE']],
    [TipoDeAviso.CITA_AGENDADA, ['PACIENTE']],
    [TipoDeAviso.CITA_CONFIRMADA, ['PACIENTE', 'RECEPCION']],
    [TipoDeAviso.CITA_CANCELADA, ['PACIENTE', 'RECEPCION']],
    [TipoDeAviso.LLEGADA_REGISTRADA, ['PACIENTE', 'RECEPCION']],
    [TipoDeAviso.ATENCION_COMPLETADA, ['PACIENTE', 'RECEPCION']],
    [TipoDeAviso.NO_ASISTIO, ['PACIENTE', 'RECEPCION']],
    [TipoDeAviso.RECORDATORIO_CITA, []],
  ])('%s -> %j', (tipo, esperados) => {
    expect(destinatarios(tipo)).toEqual(esperados);
  });

  it('dice quien hizo el cambio: «confirmada por el odontólogo»', () => {
    const [alPaciente] = redactarAvisos(
      {
        tipo: TipoDeAviso.CITA_CONFIRMADA,
        citaId: 'c1',
        actorRol: 'ODONTOLOGO',
      },
      CONTEXTO,
    );

    expect(alPaciente.titulo).toBe('Su cita fue confirmada por el odontólogo');
    expect(alPaciente.mensaje).toContain('Limpieza');
  });
});

describe('AvisosEnAppService', () => {
  function montar(
    antecedente: {
      usuarioDoctorId: string;
      urgencia: string;
      descripcion: string | null;
    } | null = null,
  ) {
    const guardados: NuevoAviso[] = [];
    const bandeja = {
      recepcionistasActivas: jest
        .fn()
        .mockResolvedValue(['recep-1', 'recep-2']),
      guardar: jest.fn((avisos: readonly NuevoAviso[]) => {
        guardados.push(...avisos);
        return Promise.resolve(
          avisos.map((a, i) => ({
            ...a,
            id: `aviso-${i}`,
            creadoEn: new Date('2026-10-12T12:00:00.000Z'),
            leidoEn: null,
          })),
        );
      }),
    } as unknown as jest.Mocked<BandejaDeAvisosPort>;
    const eventos = {
      emit: jest.fn(),
    } as unknown as jest.Mocked<EventEmitter2>;
    const servicio = new AvisosEnAppService(
      {
        contextoDe: () => Promise.resolve(CONTEXTO),
        antecedenteParaDoctor: () => Promise.resolve(antecedente),
      },
      bandeja,
      eventos,
    );

    return { servicio, bandeja, eventos, guardados };
  }

  it('reparte el aviso de recepcion entre TODAS las recepcionistas y avisa al paciente', async () => {
    const { servicio, guardados } = montar();

    await servicio.publicar({
      tipo: TipoDeAviso.RESERVA_REGISTRADA,
      citaId: 'c1',
    });

    expect(guardados.map((g) => g.usuarioId).sort()).toEqual([
      'paciente-u1',
      'recep-1',
      'recep-2',
    ]);
    expect(guardados.every((g) => g.citaId === 'c1')).toBe(true);
  });

  it('envía el antecedente solo al odontólogo asignado y conserva los avisos administrativos sin datos clínicos', async () => {
    const { servicio, guardados } = montar({
      usuarioDoctorId: 'doctor-asignado',
      urgencia: 'ALTA',
      descripcion: 'Texto privado de dolor intenso',
    });
    await servicio.publicar({
      tipo: TipoDeAviso.RESERVA_REGISTRADA,
      citaId: 'c1',
    });
    const clinicos = guardados.filter((a) => a.tipo === 'PRETRIAJE_ADJUNTO');
    expect(clinicos).toHaveLength(1);
    expect(clinicos[0]).toEqual(
      expect.objectContaining({
        usuarioId: 'doctor-asignado',
        titulo: 'Pretriaje de urgencia alta',
      }),
    );
    expect(clinicos[0].mensaje).toContain('Texto privado de dolor intenso');
    expect(
      guardados
        .filter((a) => a.usuarioId !== 'doctor-asignado')
        .every((a) => !a.mensaje.includes('Texto privado')),
    ).toBe(true);
  });

  it('también genera el aviso clínico al verificar el pago de una reserva previa', async () => {
    const { servicio, guardados } = montar({
      usuarioDoctorId: 'doctor-asignado',
      urgencia: 'BAJA',
      descripcion: null,
    });
    await servicio.publicar({
      tipo: TipoDeAviso.PAGO_CONFIRMADO,
      citaId: 'c1',
    });
    expect(guardados).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tipo: 'PRETRIAJE_ADJUNTO',
          usuarioId: 'doctor-asignado',
          titulo: 'Nueva cita con pretriaje adjunto',
        }),
      ]),
    );
  });

  it('cada fila guardada se emite en vivo a SU usuario, con el id de la base', async () => {
    const { servicio, eventos } = montar();

    await servicio.publicar({
      tipo: TipoDeAviso.PAGO_CONFIRMADO,
      citaId: 'c1',
    });

    expect(eventos.emit).toHaveBeenCalledTimes(1);
    expect(eventos.emit).toHaveBeenCalledWith(
      EVENTO_NOTIFICACION_CREADA,
      expect.objectContaining({
        destino: { usuarioId: 'paciente-u1' },
        aviso: expect.objectContaining({ id: 'aviso-0', citaId: 'c1' }),
      }),
    );
  });

  it('un aviso solo para el paciente no consulta recepcionistas', async () => {
    const { servicio, bandeja } = montar();

    await servicio.publicar({
      tipo: TipoDeAviso.PAGO_CONFIRMADO,
      citaId: 'c1',
    });

    expect(bandeja.recepcionistasActivas).not.toHaveBeenCalled();
  });

  it('un tipo solo de correo (recordatorio) no guarda ni emite nada', async () => {
    const { servicio, bandeja, eventos } = montar();

    await servicio.publicar({
      tipo: TipoDeAviso.RECORDATORIO_CITA,
      citaId: 'c1',
    });

    expect(bandeja.guardar).not.toHaveBeenCalled();
    expect(eventos.emit).not.toHaveBeenCalled();
  });
});
