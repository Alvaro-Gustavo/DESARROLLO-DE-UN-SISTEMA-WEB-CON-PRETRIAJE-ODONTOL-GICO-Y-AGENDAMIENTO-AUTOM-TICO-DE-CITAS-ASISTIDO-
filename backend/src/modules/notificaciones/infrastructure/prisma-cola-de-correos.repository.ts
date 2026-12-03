import { Injectable } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';

import { Dinero } from '../../../shared/domain/value-objects/dinero.vo';
import { TipoConCorreo } from '../../../shared/domain/ports/notificador.port';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { AdelantoDeReserva } from '../../citas/domain/value-objects/adelanto-de-reserva.vo';
import { Especialidad } from '../../doctores/domain/value-objects/especialidad.vo';
import {
  CARPETA_DEL_SISTEMA,
  PREFIJO_PUBLICO_DEL_SISTEMA,
} from '../../servicios-portal/infrastructure/almacenamiento/almacen-en-disco';
import {
  ColaDeCorreosPort,
  CorreoPendiente,
  DatosDeAviso,
} from '../domain/ports/cola-de-correos.port';

/** El unico aviso que va al odontologo; el resto va al paciente (su responsable). */
const esParaElDoctor = (tipo: TipoConCorreo): boolean =>
  tipo === 'REPROGRAMACION_SOLICITADA';

/**
 * Las citas que merecen recordatorio: el pago ya esta verificado (AGENDADA) o
 * el paciente ademas confirmo que vendra (CONFIRMADA). Una RESERVADA todavia
 * puede expirar sin pago, y recordarle una cita que quiza no tenga seria
 * enganoso.
 */
const ESTADOS_CON_RECORDATORIO = ['AGENDADA', 'CONFIRMADA'] as const;

/**
 * La cola de correos sobre la tabla `notificaciones`.
 *
 * EL DESTINATARIO SE RESUELVE AL ENCOLAR (RN-21): el correo del paciente es el
 * de su RESPONSABLE —el propio paciente si es adulto, el tutor si es un menor—,
 * y el del odontologo, el de su cuenta. Se guarda la direccion en la fila para
 * que un cambio posterior de correo no redirija un aviso ya decidido.
 *
 * LOS DATOS DE LA PLANTILLA SE LEEN AL ENVIAR, no al encolar: si la cita cambio
 * entre medias, el correo dice lo vigente. Todos los `select` son explicitos y
 * ninguno toca tablas clinicas.
 */
@Injectable()
export class PrismaColaDeCorreosRepository implements ColaDeCorreosPort {
  constructor(private readonly prisma: PrismaService) {}

  async encolar(tipo: TipoConCorreo, citaId: string): Promise<void> {
    const cita = await this.prisma.cita.findUnique({
      where: { id: citaId },
      select: {
        paciente: {
          select: { responsable: { select: { id: true, email: true } } },
        },
        doctor: { select: { usuario: { select: { id: true, email: true } } } },
      },
    });

    if (cita === null) {
      return;
    }

    const destinatario = esParaElDoctor(tipo)
      ? cita.doctor.usuario
      : cita.paciente.responsable;
    if (destinatario === null) return;

    await this.prisma.notificacion.create({
      data: {
        tipo,
        citaId,
        destinatarioId: destinatario.id,
        emailDestino: destinatario.email,
      },
    });
  }

  /**
   * UNA LECTURA Y UNA ESCRITURA PARA TODO EL DIA, no una por cita. El
   * destinatario se resuelve igual que en `encolar` —el responsable del
   * paciente— y `skipDuplicates` se traduce en `ON CONFLICT DO NOTHING` contra
   * `uq_notificaciones_recordatorio_por_cita`: si la pasada se repite, las citas
   * que ya tienen recordatorio se saltan sin error.
   */
  async encolarRecordatorios(desde: Date, hasta: Date): Promise<number> {
    const citas = await this.prisma.cita.findMany({
      where: {
        fechaHoraInicio: { gte: desde, lt: hasta },
        estado: { in: [...ESTADOS_CON_RECORDATORIO] },
      },
      select: {
        id: true,
        paciente: {
          select: { responsable: { select: { id: true, email: true } } },
        },
      },
    });

    if (citas.length === 0) {
      return 0;
    }

    const { count } = await this.prisma.notificacion.createMany({
      data: citas
        .filter((cita) => cita.paciente.responsable !== null)
        .map((cita) => ({
          tipo: 'RECORDATORIO_CITA' as const,
          citaId: cita.id,
          destinatarioId: cita.paciente.responsable!.id,
          emailDestino: cita.paciente.responsable!.email,
        })),
      skipDuplicates: true,
    });

    return count;
  }

  async pendientes(
    ahora: Date,
    limite: number,
  ): Promise<readonly CorreoPendiente[]> {
    const filas = await this.prisma.notificacion.findMany({
      where: {
        estado: 'PENDIENTE',
        programadaPara: { lte: ahora },
        citaId: { not: null },
        tipo: {
          in: [
            'RESERVA_REGISTRADA',
            'PAGO_CONFIRMADO',
            'REPROGRAMACION_SOLICITADA',
            'REPROGRAMACION_APLICADA',
            'REPROGRAMACION_RECHAZADA',
            'RECORDATORIO_CITA',
          ],
        },
      },
      orderBy: { programadaPara: 'asc' },
      take: limite,
      select: {
        id: true,
        tipo: true,
        citaId: true,
        destinatarioId: true,
        emailDestino: true,
        intentos: true,
      },
    });

    return filas.map((fila) => ({
      id: fila.id,
      tipo: fila.tipo as TipoConCorreo,
      citaId: fila.citaId as string,
      destinatarioId: fila.destinatarioId,
      emailDestino: fila.emailDestino,
      intentos: fila.intentos,
    }));
  }

  async datosDe(pendiente: CorreoPendiente): Promise<DatosDeAviso | null> {
    const cita = await this.prisma.cita.findUnique({
      where: { id: pendiente.citaId },
      select: {
        estado: true,
        fechaHoraInicio: true,
        fechaHoraFin: true,
        reservaExpiraEn: true,
        paciente: { select: { nombreCompleto: true } },
        doctor: { select: { nombrePublico: true, especialidad: true } },
        tipoTratamiento: { select: { nombre: true, precioBase: true } },
      },
    });

    if (cita === null) {
      return null;
    }

    // Un recordatorio encolado a las 08:00 cuya cita se cancelo o se movio antes
    // de salir ya no tiene nada que recordar: se descarta, no se envia.
    if (
      pendiente.tipo === 'RECORDATORIO_CITA' &&
      !(ESTADOS_CON_RECORDATORIO as readonly string[]).includes(cita.estado)
    ) {
      return null;
    }

    const profesional =
      cita.doctor.nombrePublico ??
      `Especialista en ${Especialidad.desdePersistencia(cita.doctor.especialidad).etiqueta}`;
    const adelanto = AdelantoDeReserva.desdePrecioBase(
      Dinero.desdePersistencia(cita.tipoTratamiento.precioBase.toFixed(2)),
    ).importe.aCadenaDecimal();

    return {
      destino: {
        email: pendiente.emailDestino,
        nombre: esParaElDoctor(pendiente.tipo)
          ? profesional
          : cita.paciente.nombreCompleto,
      },
      pacienteNombre: cita.paciente.nombreCompleto,
      profesional,
      tratamiento: cita.tipoTratamiento.nombre,
      inicio: cita.fechaHoraInicio,
      fin: cita.fechaHoraFin,
      reservaExpiraEn: cita.reservaExpiraEn,
      adelanto,
      qrArchivo:
        pendiente.tipo === 'RESERVA_REGISTRADA'
          ? await this.archivoDelQr()
          : null,
    };
  }

  async marcarEnviado(id: string, ahora: Date): Promise<void> {
    await this.prisma.notificacion.update({
      where: { id },
      data: {
        estado: 'ENVIADA',
        enviadaEn: ahora,
        intentos: { increment: 1 },
        ultimoError: null,
      },
    });
  }

  async marcarFallo(
    id: string,
    error: string,
    reintentarEn: Date | null,
  ): Promise<void> {
    await this.prisma.notificacion.update({
      where: { id },
      data: {
        estado: reintentarEn === null ? 'FALLIDA' : 'PENDIENTE',
        intentos: { increment: 1 },
        ultimoError: error.slice(0, 500),
        ...(reintentarEn === null ? {} : { programadaPara: reintentarEn }),
      },
    });
  }

  /**
   * La imagen del QR vigente, como archivo del disco para adjuntarla en linea.
   * La ruta sale de la base pero se reconstruye con `basename` dentro de SU
   * carpeta: un valor manipulado no puede adjuntar otro archivo del servidor.
   */
  private async archivoDelQr(): Promise<string | null> {
    const fila = await this.prisma.configuracionSistema.findUnique({
      where: { clave: 'QR_DE_COBRO' },
      select: { valor: true },
    });

    if (
      fila === null ||
      !fila.valor.startsWith(`${PREFIJO_PUBLICO_DEL_SISTEMA}/`)
    ) {
      return null;
    }

    const ruta = join(CARPETA_DEL_SISTEMA, basename(fila.valor));
    return existsSync(ruta) ? ruta : null;
  }
}
