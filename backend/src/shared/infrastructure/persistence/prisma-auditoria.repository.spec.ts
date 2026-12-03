import { Logger } from '@nestjs/common';

import { AccionAuditada } from '../../domain/ports/auditoria.port';
import type { PrismaService } from '../prisma/prisma.service';
import { PrismaAuditoriaRepository } from './prisma-auditoria.repository';

/**
 * Pruebas del adaptador de auditoria.
 *
 * Las tres propiedades que importan y que no son evidentes al leer el codigo:
 * que escribir NO bloquea a quien llama, que un fallo de base de datos se
 * degrada en vez de propagarse, y que un valor demasiado largo se recorta en
 * lugar de abortar el INSERT y perder el evento.
 */
describe('PrismaAuditoriaRepository', () => {
  let creados: Array<Record<string, unknown>>;
  let logError: jest.SpyInstance;

  const eventoMinimo = {
    accion: AccionAuditada.ERROR_SERVIDOR,
    traceId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  } as const;

  /** PrismaService falso: solo `auditoriaLog.create` se usa en este adaptador. */
  function prismaFalso(
    create: (args: { data: Record<string, unknown> }) => Promise<unknown>,
  ): PrismaService {
    return { auditoriaLog: { create } } as unknown as PrismaService;
  }

  beforeEach(() => {
    creados = [];
    logError = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('no bloquea a quien llama: `registrar` retorna antes de que el INSERT termine', async () => {
    let resolver: () => void = () => undefined;
    const repo = new PrismaAuditoriaRepository(
      prismaFalso(
        ({ data }) =>
          new Promise((cumplir) => {
            resolver = () => {
              creados.push(data);
              cumplir(undefined);
            };
          }),
      ),
    );

    repo.registrar(eventoMinimo);

    // La escritura sigue en vuelo y el llamante ya continuo. Esto es lo que
    // permite que el ciclo HTTP no espere a la auditoria.
    expect(creados).toHaveLength(0);

    resolver();
    await repo.vaciarPendientes();
    expect(creados).toHaveLength(1);
  });

  it('degrada a log critico cuando el INSERT falla, sin propagar', async () => {
    const repo = new PrismaAuditoriaRepository(
      prismaFalso(() => Promise.reject(new Error('conexion rechazada'))),
    );

    repo.registrar(eventoMinimo);

    // No lanza ni deja una promesa rechazada suelta: `vaciarPendientes` resuelve.
    await expect(repo.vaciarPendientes()).resolves.toBeUndefined();

    // Se pierde la consultabilidad, no el hecho.
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining('[AUDITORIA NO PERSISTIDA]'),
      expect.any(String),
    );
    expect(logError.mock.calls[0][0]).toContain(eventoMinimo.traceId);
  });

  it('recorta `recursoAfectado` al limite del DDL en vez de perder el evento', async () => {
    const repo = new PrismaAuditoriaRepository(
      prismaFalso(({ data }) => {
        creados.push(data);
        return Promise.resolve(undefined);
      }),
    );

    repo.registrar({ ...eventoMinimo, recursoAfectado: 'x'.repeat(400) });
    await repo.vaciarPendientes();

    // VARCHAR(150): un valor mas largo aborta el INSERT y el evento se pierde.
    expect((creados[0].recursoAfectado as string).length).toBe(150);
  });

  it('traduce el actor ausente a NULL y omite metadata no provista', async () => {
    const repo = new PrismaAuditoriaRepository(
      prismaFalso(({ data }) => {
        creados.push(data);
        return Promise.resolve(undefined);
      }),
    );

    repo.registrar(eventoMinimo);
    await repo.vaciarPendientes();

    // `usuario_id` es nullable justo para el login fallido, donde no hay identidad.
    expect(creados[0].usuarioId).toBeNull();
    expect(creados[0].recursoAfectado).toBeNull();
    // `undefined` y no `null`: en una columna Json anulable Prisma los distingue.
    expect(creados[0].metadata).toBeUndefined();
  });

  it('`vaciarPendientes` espera tambien a las escrituras encoladas durante el vaciado', async () => {
    let primera = true;
    const repo = new PrismaAuditoriaRepository(
      prismaFalso(({ data }) => {
        creados.push(data);
        if (primera) {
          primera = false;
          // Una escritura que provoca otra: un `Promise.all` sobre la foto
          // inicial la dejaria fuera y se perderia al apagar el proceso.
          repo.registrar({ ...eventoMinimo, accion: AccionAuditada.ACCESO_DENEGADO });
        }
        return Promise.resolve(undefined);
      }),
    );

    repo.registrar(eventoMinimo);
    await repo.vaciarPendientes();

    expect(creados).toHaveLength(2);
  });
});
