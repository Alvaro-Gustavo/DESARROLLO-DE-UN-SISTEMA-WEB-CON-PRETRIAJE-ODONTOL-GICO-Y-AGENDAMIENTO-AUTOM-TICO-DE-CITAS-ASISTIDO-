import { MessageEvent } from '@nestjs/common';

import { RolUsuario } from '../../auth/domain/entities/usuario.entity';
import { NotificacionCreada } from '../domain/aviso-en-vivo';
import {
  CanalDeAvisosEnVivo,
  LATIDO_MS,
  REINTENTO_MS,
} from './canal-de-avisos-en-vivo.service';

/*
  QUE SE PRUEBA: el reparto de la campanita. Cada flujo recibe SOLO lo suyo,
  late cada 25 s, y se cierra al caducar el token o al apagar el proceso.
  Temporizadores falsos: ninguna prueba espera de verdad.
*/

const RECEPCION = { id: 'u-recepcion', rol: RolUsuario.RECEPCIONISTA };
const LUCIA = { id: 'u-lucia', rol: RolUsuario.PACIENTE };
const PEDRO = { id: 'u-pedro', rol: RolUsuario.PACIENTE };

const evento = (
  destino: NotificacionCreada['destino'],
  id = 'a-1',
): NotificacionCreada => ({
  destino,
  aviso: {
    id,
    tipo: 'PAGO_CONFIRMADO',
    titulo: 'Tu cita ha sido confirmada',
    mensaje: 'Endodoncia molar',
    citaId: 'c-1',
    creadoEn: '2030-03-01T12:00:00.000Z',
  },
});

function escuchar(canal: CanalDeAvisosEnVivo, s: typeof LUCIA, duracionMs = 900_000) {
  const recibidos: MessageEvent[] = [];
  let cerrado = false;
  const suscripcion = canal
    .flujoPara(s, duracionMs)
    .subscribe({ next: (m) => recibidos.push(m), complete: () => (cerrado = true) });

  return {
    recibidos,
    avisos: () => recibidos.filter((m) => m.type === 'aviso'),
    cerrado: () => cerrado,
    suscripcion,
  };
}

describe('CanalDeAvisosEnVivo', () => {
  let canal: CanalDeAvisosEnVivo;

  beforeEach(() => {
    jest.useFakeTimers();
    canal = new CanalDeAvisosEnVivo();
  });

  afterEach(() => {
    canal.onModuleDestroy();
    jest.useRealTimers();
  });

  it('abre con `conectado`, que fija el reintento del navegador', () => {
    const lucia = escuchar(canal, LUCIA);

    expect(lucia.recibidos[0]).toEqual({ type: 'conectado', data: {}, retry: REINTENTO_MS });
  });

  it('un aviso a un usuario llega SOLO a ese usuario', () => {
    const lucia = escuchar(canal, LUCIA);
    const pedro = escuchar(canal, PEDRO);
    const recepcion = escuchar(canal, RECEPCION);

    canal.recibir(evento({ usuarioId: 'u-lucia' }));

    expect(lucia.avisos()).toHaveLength(1);
    expect(lucia.avisos()[0]).toMatchObject({ type: 'aviso', id: 'a-1' });
    expect(pedro.avisos()).toHaveLength(0);
    expect(recepcion.avisos()).toHaveLength(0);
  });

  it('un aviso al rol RECEPCIONISTA llega a toda la recepcion y a ningun paciente', () => {
    const recepcion1 = escuchar(canal, RECEPCION);
    const recepcion2 = escuchar(canal, { id: 'u-recepcion-2', rol: RolUsuario.RECEPCIONISTA });
    const lucia = escuchar(canal, LUCIA);

    canal.recibir(evento({ rol: 'RECEPCIONISTA' }));

    expect(recepcion1.avisos()).toHaveLength(1);
    expect(recepcion2.avisos()).toHaveLength(1);
    expect(lucia.avisos()).toHaveLength(0);
  });

  it('late cada 25 s para que el proxy no corte la conexion', () => {
    const lucia = escuchar(canal, LUCIA);

    jest.advanceTimersByTime(LATIDO_MS * 2);

    expect(lucia.recibidos.filter((m) => m.type === 'latido')).toHaveLength(2);
  });

  it('se cierra solo al caducar el access token', () => {
    const lucia = escuchar(canal, LUCIA, 60_000);

    jest.advanceTimersByTime(59_999);
    expect(lucia.cerrado()).toBe(false);

    jest.advanceTimersByTime(1);
    expect(lucia.cerrado()).toBe(true);
  });

  it('al cerrar la pestana se cancela el latido: no quedan temporizadores', () => {
    const lucia = escuchar(canal, LUCIA);

    lucia.suscripcion.unsubscribe();

    expect(jest.getTimerCount()).toBe(0);
  });

  it('al apagar el proceso cierra todos los flujos abiertos', () => {
    const lucia = escuchar(canal, LUCIA);
    const recepcion = escuchar(canal, RECEPCION);

    canal.onModuleDestroy();

    expect(lucia.cerrado()).toBe(true);
    expect(recepcion.cerrado()).toBe(true);
  });
});
