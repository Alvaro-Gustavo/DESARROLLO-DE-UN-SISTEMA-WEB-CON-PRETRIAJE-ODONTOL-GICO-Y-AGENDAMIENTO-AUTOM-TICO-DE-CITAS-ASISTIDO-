'use client';

import { useCallback, useEffect, useState } from 'react';

import { api } from '@/lib/http/cliente';
import { obtenerPerfil } from '@/lib/sesion';

/** Lo que el backend envia en cada evento `aviso` (ver `AvisoEnVivo`). */
export interface AvisoEnVivo {
  readonly id: string;
  readonly tipo: string;
  readonly titulo: string;
  readonly mensaje: string;
  readonly citaId: string | null;
  /** ISO 8601. */
  readonly creadoEn: string;
  /** Solo lo trae la bandeja; un aviso recien llegado por SSE no esta leido. */
  readonly leido?: boolean;
}

/** `GET /notificaciones`: la bandeja guardada en el servidor. */
interface Bandeja {
  readonly avisos: readonly AvisoEnVivo[];
  readonly noLeidos: number;
}

export const RUTA_DEL_STREAM = '/notificaciones/stream';

/** Cuantos avisos se guardan en la lista: es una campanita, no un historial. */
const MAXIMO_DE_AVISOS = 20;

/** Esperas entre intentos de recuperar la conexion: 5 s, 10 s, 20 s... hasta 60 s. */
const ESPERA_INICIAL_MS = 5_000;
const ESPERA_MAXIMA_MS = 60_000;

export interface NotificacionesEnVivo {
  readonly marcarLeido: (id: string) => void;
  /** Los mas recientes primero. */
  readonly avisos: readonly AvisoEnVivo[];
  readonly noLeidos: number;
  readonly conectado: boolean;
  readonly marcarLeidos: () => void;
}

const esAviso = (valor: unknown): valor is AvisoEnVivo => {
  if (typeof valor !== 'object' || valor === null) {
    return false;
  }
  const v = valor as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    typeof v.titulo === 'string' &&
    typeof v.mensaje === 'string' &&
    typeof v.creadoEn === 'string'
  );
};

/**
 * La conexion de la campanita: un `EventSource` hacia `GET /notificaciones/stream`.
 *
 * EL TOKEN VA EN LA COOKIE, NO EN LA URL. `EventSource` no admite cabeceras,
 * pero el stream pasa por el proxy de Next —mismo origen— y el navegador adjunta
 * solo la cookie HttpOnly de sesion, igual que en cualquier `fetch` del cliente.
 * Un `?token=` acabaria en el historial y en los logs del proxy, y obligaria a
 * leer desde JavaScript un token que hoy JavaScript no puede leer.
 *
 * DOS CLASES DE CORTE, Y SOLO UNA LA RESUELVE EL NAVEGADOR:
 *
 *   - La conexion se cae (red, reinicio del backend, o el backend cierra el
 *     flujo al caducar el token): `EventSource` reconecta solo, tras el `retry`
 *     que fijo el servidor (10 s).
 *   - El servidor RECHAZA la reconexion (401 porque la cookie ya caduco):
 *     `EventSource` se rinde para siempre (`readyState === CLOSED`). Aqui se
 *     pide el perfil, que pasa por el cliente HTTP y RENUEVA la sesion si hace
 *     falta, y se reabre. Si ni asi, se reintenta con espera creciente.
 *
 * LOS AVISOS VIVEN EN MEMORIA: lo que llego mientras la pestana estaba abierta.
 * Lo persistente es el correo.
 *
 * @param activo `false` no abre nada (p. ej. un rol sin campanita).
 */
export function useNotificacionesSSE(activo = true): NotificacionesEnVivo {
  // Lista y contador en UN estado: un aviso repetido (mismo `id`) no entra en
  // la lista ni suma, y la actualizacion es una sola, sin efectos laterales en
  // el actualizador (React puede invocarlo dos veces en modo estricto).
  const [estado, setEstado] = useState<{
    readonly avisos: readonly AvisoEnVivo[];
    readonly noLeidos: number;
  }>({ avisos: [], noLeidos: 0 });
  const [conectado, setConectado] = useState(false);

  useEffect(() => {
    // jsdom y navegadores muy antiguos: sin EventSource, sin campanita en vivo.
    if (!activo || typeof EventSource === 'undefined') {
      return;
    }

    let fuente: EventSource | null = null;
    let temporizador: ReturnType<typeof setTimeout> | null = null;
    let espera = ESPERA_INICIAL_MS;
    let desmontado = false;

    const alRecibir = (evento: MessageEvent<string>) => {
      let aviso: unknown;
      try {
        aviso = JSON.parse(evento.data);
      } catch {
        return;
      }
      if (!esAviso(aviso)) {
        return;
      }
      setEstado((previo) =>
        previo.avisos.some((p) => p.id === aviso.id)
          ? previo
          : {
              avisos: [aviso, ...previo.avisos].slice(0, MAXIMO_DE_AVISOS),
              noLeidos: previo.noLeidos + 1,
            },
      );
    };

    /*
      LA BANDEJA DEL SERVIDOR, al montar y en cada reconexion. Es lo que hace
      que un aviso no se pierda si la pantalla no estaba abierta: el SSE solo
      adelanta los nuevos, la fuente de verdad es `GET /notificaciones`.
      Se fusiona con lo que ya llego en vivo, sin duplicar por id.
    */
    const cargarBandeja = () => {
      api
        .get<Bandeja>('/notificaciones')
        .then((bandeja) => {
          if (desmontado) {
            return;
          }
          setEstado((previo) => {
            const ids = new Set(bandeja.avisos.map((a) => a.id));
            const soloEnVivo = previo.avisos.filter(
              (a) => !ids.has(a.id) && a.leido !== true,
            );
            return {
              avisos: [...soloEnVivo, ...bandeja.avisos].slice(
                0,
                MAXIMO_DE_AVISOS,
              ),
              noLeidos: bandeja.noLeidos + soloEnVivo.length,
            };
          });
        })
        .catch(() => {
          // Sin bandeja la campanita sigue funcionando en vivo.
        });
    };

    const recuperar = () => {
      temporizador = setTimeout(() => {
        // El perfil pasa por el cliente HTTP, que renueva la sesion ante un 401.
        obtenerPerfil()
          .then(() => {
            espera = ESPERA_INICIAL_MS;
            abrir();
          })
          .catch(() => {
            espera = Math.min(espera * 2, ESPERA_MAXIMA_MS);
            if (!desmontado) {
              recuperar();
            }
          });
      }, espera);
    };

    function abrir() {
      if (desmontado) {
        return;
      }
      fuente = new EventSource(RUTA_DEL_STREAM, { withCredentials: true });
      fuente.addEventListener('aviso', alRecibir as EventListener);
      fuente.onopen = () => {
        setConectado(true);
        cargarBandeja();
      };
      fuente.onerror = () => {
        setConectado(false);
        if (fuente?.readyState === EventSource.CLOSED) {
          fuente.close();
          fuente = null;
          recuperar();
        }
        // CONNECTING: el navegador ya esta reconectando por su cuenta.
      };
    }

    abrir();

    return () => {
      desmontado = true;
      if (temporizador !== null) {
        clearTimeout(temporizador);
      }
      fuente?.close();
    };
  }, [activo]);

  const marcarLeidos = useCallback(() => {
    setEstado((previo) => ({
      avisos: previo.avisos.map((a) => ({ ...a, leido: true })),
      noLeidos: 0,
    }));
    // Se guarda en el servidor: al recargar no vuelven a contar como nuevos.
    api.post('/notificaciones/leidas').catch(() => undefined);
  }, []);
  const marcarLeido = useCallback((id: string) => {
    setEstado((previo) => ({
      avisos: previo.avisos.map((a) =>
        a.id === id ? { ...a, leido: true } : a,
      ),
      noLeidos: Math.max(
        0,
        previo.noLeidos -
          (previo.avisos.some((a) => a.id === id && !a.leido) ? 1 : 0),
      ),
    }));
    api
      .post(`/notificaciones/${encodeURIComponent(id)}/leida`)
      .catch(() => undefined);
  }, []);

  return {
    avisos: estado.avisos,
    noLeidos: estado.noLeidos,
    conectado,
    marcarLeidos,
    marcarLeido,
  };
}
