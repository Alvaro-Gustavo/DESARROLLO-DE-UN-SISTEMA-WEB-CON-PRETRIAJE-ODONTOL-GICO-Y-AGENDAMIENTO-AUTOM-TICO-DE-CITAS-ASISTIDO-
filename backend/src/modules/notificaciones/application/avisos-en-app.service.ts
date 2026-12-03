import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

import {
  AvisoDeCita,
  TipoDeAviso,
} from '../../../shared/domain/ports/notificador.port';
import {
  EVENTO_NOTIFICACION_CREADA,
  NotificacionCreada,
} from '../domain/aviso-en-vivo';
import {
  BANDEJA_DE_AVISOS,
  BandejaDeAvisosPort,
  NuevoAviso,
} from '../domain/ports/bandeja-de-avisos.port';
import {
  CONTEXTO_DE_AVISO,
  ContextoDeAviso,
  ContextoDeAvisoPort,
} from '../domain/ports/contexto-de-aviso.port';

/** «mié 14 oct, 15:30», en la hora de la clinica. */
const cuando = (fecha: Date): string =>
  new Intl.DateTimeFormat('es-BO', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'America/La_Paz',
  }).format(fecha);

/** Quien hizo el cambio, en palabras: «por el odontologo», «por recepcion». */
const porQuien = (rol: string | undefined): string => {
  switch (rol) {
    case 'ODONTOLOGO':
      return ' por el odontólogo';
    case 'RECEPCIONISTA':
      return ' por recepción';
    case 'SUPERADMIN':
      return ' por administración';
    default:
      return '';
  }
};

export type Destinatario = 'PACIENTE' | 'RECEPCION';

export interface Redaccion {
  readonly para: Destinatario;
  readonly titulo: string;
  readonly mensaje: string;
}

/**
 * QUE AVISO RECIBE QUIEN, para cada hecho de una cita. Funcion pura: es la
 * tabla que se prueba y la que hay que tocar para cambiar un texto.
 *
 * Regla general: el PACIENTE se entera de todo lo que le pasa a su cita, y
 * RECEPCION de lo que tiene que atender (reservas sin cobrar, pagos declarados,
 * solicitudes) y de los cambios que hace el odontologo en la agenda.
 */
export function redactarAvisos(
  aviso: AvisoDeCita,
  c: ContextoDeAviso,
): Redaccion[] {
  const cita = `${c.tratamiento} · ${cuando(c.inicio)}`;
  const deQuien = `${c.pacienteNombre} · ${cita}`;
  const por = porQuien(aviso.actorRol);

  switch (aviso.tipo) {
    case TipoDeAviso.RESERVA_REGISTRADA:
      return [
        {
          para: 'RECEPCION',
          titulo: 'Nueva reserva pendiente de pago',
          mensaje: deQuien,
        },
        {
          para: 'PACIENTE',
          titulo: 'Reserva registrada: falta pagar el adelanto',
          mensaje: `${cita}. Pague el 30% por QR desde «Mis citas» para asegurar la hora.`,
        },
      ];

    case TipoDeAviso.CITA_AGENDADA:
      return [
        {
          para: 'PACIENTE',
          titulo: `Tiene una cita agendada${por}`,
          mensaje: cita,
        },
      ];

    case TipoDeAviso.PAGO_DECLARADO:
      return [
        {
          para: 'RECEPCION',
          titulo: 'El paciente indica que ya pagó el adelanto',
          mensaje: `${deQuien}. Verifique el pago y confirme la reserva.`,
        },
      ];

    case TipoDeAviso.PAGO_CONFIRMADO:
      return [
        {
          para: 'PACIENTE',
          titulo: 'Pago verificado: su cita está asegurada',
          mensaje: cita,
        },
      ];

    case TipoDeAviso.REPROGRAMACION_SOLICITADA:
      return [
        {
          para: 'RECEPCION',
          titulo: 'Solicitud de cambio de horario',
          mensaje: `${deQuien}. Revísela en «Solicitudes de cambio».`,
        },
      ];

    case TipoDeAviso.REPROGRAMACION_APLICADA:
      return [
        {
          para: 'PACIENTE',
          titulo: 'Su cambio de horario fue aprobado',
          mensaje: `Nueva fecha: ${cita}`,
        },
      ];

    case TipoDeAviso.REPROGRAMACION_RECHAZADA:
      return [
        {
          para: 'PACIENTE',
          titulo: 'Su solicitud de cambio no fue aprobada',
          mensaje: `Su cita se mantiene: ${cita}`,
        },
      ];

    case TipoDeAviso.CITA_CONFIRMADA:
      return [
        {
          para: 'PACIENTE',
          titulo: `Su cita fue confirmada${por}`,
          mensaje: cita,
        },
        {
          para: 'RECEPCION',
          titulo: `Cita confirmada${por}`,
          mensaje: deQuien,
        },
      ];

    case TipoDeAviso.CITA_CANCELADA:
      return [
        {
          para: 'PACIENTE',
          titulo: `Su cita fue cancelada${por}`,
          mensaje: cita,
        },
        { para: 'RECEPCION', titulo: `Cita cancelada${por}`, mensaje: deQuien },
      ];

    case TipoDeAviso.LLEGADA_REGISTRADA:
      return [
        { para: 'PACIENTE', titulo: 'Llegada registrada', mensaje: cita },
        {
          para: 'RECEPCION',
          titulo: `Llegada registrada${por}`,
          mensaje: deQuien,
        },
      ];

    case TipoDeAviso.ATENCION_INICIADA:
      return [
        { para: 'RECEPCION', titulo: 'Paciente en atención', mensaje: deQuien },
      ];

    case TipoDeAviso.ATENCION_COMPLETADA:
      return [
        { para: 'PACIENTE', titulo: 'Atención completada', mensaje: cita },
        {
          para: 'RECEPCION',
          titulo: `Atención completada${por}`,
          mensaje: deQuien,
        },
      ];

    case TipoDeAviso.NO_ASISTIO:
      return [
        {
          para: 'PACIENTE',
          titulo: 'Se registró su inasistencia',
          mensaje: `${cita}. Si fue un error, comuníquese con la clínica.`,
        },
        {
          para: 'RECEPCION',
          titulo: `Inasistencia registrada${por}`,
          mensaje: deQuien,
        },
      ];

    default:
      // RECORDATORIO_CITA va solo por correo.
      return [];
  }
}

/**
 * Convierte un hecho de una cita en avisos de la campanita: los redacta, los
 * guarda uno por destinatario en `avisos_en_app` y los emite en vivo por SSE.
 *
 * GUARDAR ANTES DE EMITIR, y es lo que arregla la campanita: antes el aviso
 * solo existia en el evento, y quien no tenia la pantalla abierta en ese
 * instante no se enteraba nunca. Ahora el SSE es un atajo para quien esta
 * conectado; la bandeja es la fuente de verdad.
 */
@Injectable()
export class AvisosEnAppService {
  constructor(
    @Inject(CONTEXTO_DE_AVISO) private readonly contextos: ContextoDeAvisoPort,
    @Inject(BANDEJA_DE_AVISOS) private readonly bandeja: BandejaDeAvisosPort,
    private readonly eventos: EventEmitter2,
  ) {}

  async publicar(aviso: AvisoDeCita): Promise<void> {
    const contexto = await this.contextos.contextoDe(aviso.citaId);

    if (contexto === null) {
      return;
    }

    const redacciones = redactarAvisos(aviso, contexto);
    const conAntecedente = [
      TipoDeAviso.RESERVA_REGISTRADA,
      TipoDeAviso.CITA_AGENDADA,
      TipoDeAviso.PAGO_CONFIRMADO,
      TipoDeAviso.CITA_CONFIRMADA,
      TipoDeAviso.REPROGRAMACION_APLICADA,
    ] as readonly string[];
    const antecedente = conAntecedente.includes(aviso.tipo)
      ? await this.contextos.antecedenteParaDoctor(aviso.citaId)
      : null;

    if (redacciones.length === 0) {
      return;
    }

    const recepcion = redacciones.some((r) => r.para === 'RECEPCION')
      ? await this.bandeja.recepcionistasActivas()
      : [];

    const filas: NuevoAviso[] = redacciones.flatMap((r) =>
      (r.para === 'PACIENTE'
        ? contexto.responsableId
          ? [contexto.responsableId]
          : []
        : recepcion
      ).map((usuarioId) => ({
        usuarioId,
        tipo: aviso.tipo,
        titulo: r.titulo,
        mensaje: r.mensaje.slice(0, 400),
        citaId: aviso.citaId,
      })),
    );

    // Fila independiente: el texto clínico nunca se añade a la redacción
    // administrativa ni a la lista de destinatarios de recepción.
    if (antecedente) {
      const descripcion = antecedente.descripcion?.replace(/\s+/gu, ' ').trim();
      filas.push({
        usuarioId: antecedente.usuarioDoctorId,
        tipo: 'PRETRIAJE_ADJUNTO',
        citaId: aviso.citaId,
        titulo:
          antecedente.urgencia === 'ALTA'
            ? 'Pretriaje de urgencia alta'
            : 'Nueva cita con pretriaje adjunto',
        mensaje:
          `${contexto.pacienteNombre.slice(0, 100)} · ${contexto.tratamiento.slice(0, 100)} · ${cuando(contexto.inicio)}\n${descripcion ? descripcion.slice(0, 140) + (descripcion.length > 140 ? '…' : '') : 'Orientación adjunta; motivo original no disponible.'}`.slice(
            0,
            400,
          ),
      });
    }

    for (const guardado of await this.bandeja.guardar(filas)) {
      const evento: NotificacionCreada = {
        destino: { usuarioId: guardado.usuarioId },
        aviso: {
          id: guardado.id,
          tipo: guardado.tipo,
          titulo: guardado.titulo,
          mensaje: guardado.mensaje,
          citaId: guardado.citaId,
          creadoEn: guardado.creadoEn.toISOString(),
        },
      };

      this.eventos.emit(EVENTO_NOTIFICACION_CREADA, evento);
    }
  }
}
