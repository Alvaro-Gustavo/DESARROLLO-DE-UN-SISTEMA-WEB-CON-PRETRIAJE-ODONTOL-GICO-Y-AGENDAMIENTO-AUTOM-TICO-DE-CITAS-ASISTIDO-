import {
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { bloquearAgendaDelOdontologo } from '../../../shared/infrastructure/prisma/agenda-concurrente';
import { Solicitante } from '../../../shared/domain/solicitante';
import {
  NOTIFICADOR_PORT,
  NotificadorPort,
  TipoDeAviso,
} from '../../../shared/domain/ports/notificador.port';
import { ValorInvalidoError } from '../../../shared/domain/errors/domain.error';
import { RolUsuario } from '../../auth/domain/entities/usuario.entity';
import { AgendarCitaDto } from '../presentation/dtos/agendar-cita.dto';
import { ClaveIdempotencia } from '../domain/value-objects/clave-idempotencia.vo';
import { AdelantoDeReserva } from '../domain/value-objects/adelanto-de-reserva.vo';
import { Dinero } from '../../../shared/domain/value-objects/dinero.vo';
import { RangoHorario } from '../domain/value-objects/rango-horario.vo';
import { RetencionDeReserva } from '../domain/value-objects/retencion-de-reserva.vo';
import { NombreCompleto } from '../../pacientes/domain/value-objects/nombre-completo.vo';
import { FechaNacimiento } from '../../pacientes/domain/value-objects/fecha-nacimiento.vo';
import { TelefonoContacto } from '../../pacientes/domain/value-objects/telefono-contacto.vo';

@Injectable()
export class AgendamientoPresencialService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR_PORT) private readonly avisos: NotificadorPort,
  ) {}
  private autorizar(s: Solicitante) {
    if (![RolUsuario.RECEPCIONISTA, RolUsuario.SUPERADMIN].includes(s.rol))
      throw new ForbiddenException(
        'Solo recepción puede registrar pagos presenciales',
      );
  }
  async crear(
    dto: AgendarCitaDto,
    s: Solicitante,
    claveCruda: unknown,
  ): Promise<string> {
    this.autorizar(s);
    const opciones = dto.presencial!;
    const clave = ClaveIdempotencia.crear(claveCruda).valor;
    if (!dto.pacienteId && !opciones.nuevoPaciente)
      throw new BadRequestException(
        'Seleccione un paciente o complete el registro presencial',
      );
    if (dto.pacienteId && opciones.nuevoPaciente)
      throw new BadRequestException(
        'Elija un paciente registrado o uno nuevo, no ambos',
      );
    const operacion = 'agendar-presencial';
    let resultado: { id: string; nueva: boolean };
    try {
      const rango = RangoHorario.crear(dto.fechaHoraInicio, dto.fechaHoraFin);
      resultado = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT true AS bloqueada FROM pg_advisory_xact_lock(hashtext(${operacion + clave})::bigint)`;
        const anterior = await tx.claveIdempotencia.findUnique({
          where: { operacion_clave: { operacion, clave } },
        });
        if (anterior) {
          if (anterior.usuarioId !== s.usuarioId || !anterior.recursoId)
            throw new ConflictException('La clave pertenece a otra operación');
          return { id: anterior.recursoId, nueva: false };
        }
        await bloquearAgendaDelOdontologo(tx, dto.doctorId);
        const tipo = await tx.tipoTratamiento.findFirst({
          where: {
            id: dto.tipoTratamientoId,
            doctorId: dto.doctorId,
            activo: true,
          },
        });
        if (
          !tipo ||
          (dto.pacienteId &&
            !(await tx.paciente.findUnique({ where: { id: dto.pacienteId } })))
        )
          throw new NotFoundException('Paciente o tratamiento no disponible');
        if (rango.duracionMinutos() !== tipo.duracionMinutos)
          throw new ValorInvalidoError(
            'La duración debe coincidir con el tratamiento',
          );
        const ahora = new Date();
        const verificado = opciones.pago === 'VERIFICADO';
        // El mostrador admite el minuto en curso con pago recibido. Una
        // reserva pendiente conserva el margen de pago y nunca se retrodata.
        const limiteInicio = verificado
          ? Math.floor(ahora.getTime() / 60_000) * 60_000
          : ahora.getTime();
        if (rango.inicio.getTime() < limiteInicio)
          throw new ValorInvalidoError('Elija un horario futuro');
        const porcentaje = opciones.porcentaje ?? 30;
        const total = Dinero.desdePersistencia(tipo.precioBase.toFixed(2));
        const pago =
          porcentaje === 100
            ? total
            : AdelantoDeReserva.desdePrecioBase(total).importe;
        const retencion = verificado
          ? null
          : RetencionDeReserva.crear(ahora, rango.inicio).vence;
        let pacienteId = dto.pacienteId;
        if (opciones.nuevoPaciente) {
          const nuevo = opciones.nuevoPaciente;
          const datos = {
            nombreCompleto: NombreCompleto.crear(nuevo.nombreCompleto).valor,
            fechaNacimiento: FechaNacimiento.crear(nuevo.fechaNacimiento, ahora)
              .valor,
            telefonoContacto: TelefonoContacto.crear(nuevo.telefonoContacto)
              .valor,
          };
          const paciente = await tx.paciente.create({
            data: {
              ...datos,
              registroPresencial: true,
              usuarioId: null,
              responsableUsuarioId: null,
            },
          });
          pacienteId = paciente.id;
        }
        const fila = await tx.cita.create({
          data: {
            pacienteId: pacienteId!,
            doctorId: dto.doctorId,
            tipoTratamientoId: dto.tipoTratamientoId,
            fechaHoraInicio: rango.inicio,
            fechaHoraFin: rango.fin,
            creadoPor: s.usuarioId,
            estado: verificado ? 'AGENDADA' : 'RESERVADA',
            reservaExpiraEn: retencion,
            notaRecepcion: opciones.nota?.trim() || null,
            medioPago: verificado ? (opciones.medio ?? 'EFECTIVO') : null,
            porcentajePago: verificado ? porcentaje : 30,
            precioConfirmado: verificado ? tipo.precioBase : null,
            adelantoConfirmado: verificado
              ? new Prisma.Decimal(pago.aCadenaDecimal())
              : null,
            pagoConfirmadoEn: verificado ? ahora : null,
          },
        });
        if (verificado && !pago.esCero())
          await tx.transaccionFinanciera.create({
            data: {
              pacienteId: fila.pacienteId,
              citaId: fila.id,
              tipoMovimiento: 'PAGO',
              monto: '-' + pago.aCadenaDecimal(),
              registradoPor: s.usuarioId,
            },
          });
        await tx.claveIdempotencia.create({
          data: {
            operacion,
            clave,
            usuarioId: s.usuarioId,
            recursoId: fila.id,
          },
        });
        return { id: fila.id, nueva: true };
      });
    } catch (error) {
      if (error instanceof ValorInvalidoError)
        throw new BadRequestException(error.message);
      if (
        error instanceof Error &&
        (error.message.includes('23P01') ||
          error.message.includes('excl_citas_doctor'))
      )
        throw new ConflictException(
          'El horario acaba de ocuparse. Elija otro.',
        );
      throw error;
    }
    if (resultado.nueva)
      await this.avisos.encolar({
        tipo:
          opciones.pago === 'VERIFICADO'
            ? TipoDeAviso.PAGO_CONFIRMADO
            : TipoDeAviso.RESERVA_REGISTRADA,
        citaId: resultado.id,
        actorRol: s.rol,
      });
    return resultado.id;
  }
  async mantenerPendiente(
    id: string,
    observacion: string | undefined,
    s: Solicitante,
  ) {
    this.autorizar(s);
    const r = await this.prisma.cita.updateMany({
      where: { id, estado: 'RESERVADA' },
      data: {
        pagoRevisadoEn: new Date(),
        observacionPago: observacion?.trim() || null,
      },
    });
    if (!r.count)
      throw new ConflictException('La reserva ya no está pendiente de pago');
  }
  async datosPara(ids: string[], s: Solicitante) {
    this.autorizar(s);
    if (!ids.length) return new Map();
    const [filas, reportes] = await Promise.all([
      this.prisma.cita.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          notaRecepcion: true,
          observacionPago: true,
          pagoRevisadoEn: true,
          medioPago: true,
          porcentajePago: true,
          paciente: {
            select: { nombreCompleto: true, telefonoContacto: true },
          },
          doctor: { select: { nombrePublico: true, especialidad: true } },
          tipoTratamiento: { select: { nombre: true, precioBase: true } },
        },
      }),
      this.prisma.avisoEnApp.findMany({
        where: { citaId: { in: ids }, tipo: 'PAGO_DECLARADO' },
        select: { citaId: true, creadoEn: true },
        orderBy: { creadoEn: 'desc' },
      }),
    ]);
    return new Map(
      filas.map((f) => [
        f.id,
        {
          nombrePaciente: f.paciente.nombreCompleto,
          telefono: f.paciente.telefonoContacto,
          profesional: f.doctor.nombrePublico,
          especialidad: f.doctor.especialidad,
          tratamiento: f.tipoTratamiento.nombre,
          precioBase: f.tipoTratamiento.precioBase.toFixed(2),
          nota: f.notaRecepcion,
          observacion: f.observacionPago,
          medioPago: f.medioPago,
          pagoReportado: reportes.some(
            (r) =>
              r.citaId === f.id &&
              (!f.pagoRevisadoEn || r.creadoEn > f.pagoRevisadoEn),
          ),
        },
      ]),
    );
  }
}
