import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import { Throttle, ThrottlerGuard } from '@nestjs/throttler';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { CsrfGuard } from '../../../../shared/presentation/guards/csrf.guard';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Roles } from '../../../auth/presentation/decorators/roles.decorator';
import { UsuarioActual } from '../../../auth/presentation/decorators/usuario-actual.decorator';
import type { UsuarioAutenticado } from '../../../auth/presentation/peticion-autenticada';
import { AgendarCitaUseCase } from '../../application/use-cases/agendar-cita.use-case';
import { CalcularRiesgoInasistenciaUseCase } from '../../application/use-cases/calcular-riesgo-inasistencia.use-case';
import { CambiarEstadoCitaUseCase } from '../../application/use-cases/cambiar-estado-cita.use-case';
import { ConfirmarPagoDeReservaUseCase } from '../../application/use-cases/confirmar-pago-de-reserva.use-case';
import { DeclararPagoDeReservaUseCase } from '../../application/use-cases/declarar-pago-de-reserva.use-case';
import { ListarCitasUseCase } from '../../application/use-cases/listar-citas.use-case';
import { ObtenerCitaUseCase } from '../../application/use-cases/obtener-cita.use-case';
import { VistaClinicaDeCitas } from '../../application/vista-clinica-de-citas';
import { AgendamientoPresencialService } from '../../application/agendamiento-presencial.service';
import { RevisionPagoDto } from '../dtos/presencial.dto';
import { FichasConfirmadasDeCitas } from '../../application/fichas-confirmadas-de-citas';
import type { RiesgoInasistencia } from '../../domain/riesgo-inasistencia';
import {
  CitaRespuesta,
  PaginaRespuesta,
  aCitaRespuesta,
  aPaginaRespuesta,
} from '../cita.respuesta';
import {
  ConfirmacionRespuesta,
  aConfirmacionRespuesta,
} from '../confirmacion.respuesta';
import { ClaveDeIdempotencia } from '../decorators/clave-idempotencia.decorator';
import { AgendarCitaDto } from '../dtos/agendar-cita.dto';
import { CambiarEstadoCitaDto } from '../dtos/cambiar-estado-cita.dto';
import { ListarCitasQueryDto } from '../dtos/listar-citas.query.dto';

/**
 * API de la agenda.
 *
 * No lleva @Publico en ningun metodo, asi que JwtAuthGuard —global— exige token
 * valido en todos.
 *
 * EL PACIENTE ALCANZA TRES DE LOS SEIS: listar (sus propias citas, desde el
 * 2026-09-25) y crear (su propia reserva, desde la fase 4), mas obtener una cita
 * concreta. En los tres casos el decorador @Roles NO es lo que lo hace seguro:
 * el alcance lo impone el caso de uso resolviendo el expediente desde el token.
 * La confirmacion de pago queda fuera a proposito —ver RN-06 en
 * ConfirmarPagoDeReservaUseCase: el adelanto es una barrera, y una barrera que el
 * interesado puede declarar satisfecha no es una barrera.
 *
 * NO existe DELETE. `citas` es referenciada por fichas_clinicas y
 * transacciones_financieras con ON DELETE RESTRICT: borrar una cita destruiria
 * el vinculo entre un acto clinico y su cobro. La baja es la transicion a
 * CANCELADA, que ademas es el unico estado que libera la franja del doctor en
 * el EXCLUDE parcial.
 */
@Controller('citas')
export class CitasController {
  constructor(
    private readonly agendarCita: AgendarCitaUseCase,
    private readonly obtenerCita: ObtenerCitaUseCase,
    private readonly listarCitas: ListarCitasUseCase,
    private readonly cambiarEstadoCita: CambiarEstadoCitaUseCase,
    private readonly calcularRiesgo: CalcularRiesgoInasistenciaUseCase,
    private readonly confirmarPago: ConfirmarPagoDeReservaUseCase,
    private readonly vistaClinica: VistaClinicaDeCitas,
    private readonly declararPago: DeclararPagoDeReservaUseCase,
    private readonly fichasConfirmadas: FichasConfirmadasDeCitas,
    private readonly presencial: AgendamientoPresencialService,
  ) {}

  /**
   * Agendar o reservar, segun quien llame (RF-07, RN-05).
   *
   * ABIERTO AL PACIENTE EN LA FASE 4, y es el cierre del primero de los tres
   * huecos que comprometian el titulo de la tesis: hasta ahora «el paciente no
   * puede reservar» era literalmente cierto, porque este decorador decia
   * `@Roles(SUPERADMIN, RECEPCIONISTA)`.
   *
   * EL ODONTOLOGO SIGUE FUERA, y no por descuido: consulta su agenda, no la
   * compone. Esa decision no ha cambiado.
   *
   * EL ROL NO BASTA, Y AQUI ESO ES LO IMPORTANTE. Dejar entrar al PACIENTE abre la
   * puerta a que declare el expediente de otra persona en el cuerpo, y eso no lo
   * puede impedir un guard: `RolesGuard` sabe que el rol vale para el endpoint,
   * pero no de quien es el `pacienteId` que viene en el JSON. Esa comprobacion la
   * hace `AgendarCitaUseCase`, que IMPONE el expediente del token y responde 403 si
   * llega uno ajeno (ASVS V4.1.3, autorizacion de dos escalones).
   *
   * Devuelve 409 si el doctor ya tiene una cita cruzada. Ese rechazo lo produce
   * PostgreSQL, no este codigo: ver AgendarCitaUseCase.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA, RolUsuario.PACIENTE)
  async crear(
    @Body() dto: AgendarCitaDto,
    @ClaveDeIdempotencia() clave: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<CitaRespuesta> {
    if (dto.presencial) {
      const id = await this.presencial.crear(
        dto,
        this.aSolicitante(usuario),
        clave,
      );
      return this.obtener(id, usuario);
    }
    const cita = await this.agendarCita.ejecutar(
      {
        pacienteId: dto.pacienteId,
        doctorId: dto.doctorId,
        tipoTratamientoId: dto.tipoTratamientoId,
        triajeSesionId: dto.triajeSesionId,
        fechaHoraInicio: dto.fechaHoraInicio,
        fechaHoraFin: dto.fechaHoraFin,
      },
      this.aSolicitante(usuario),
    );

    return aCitaRespuesta(cita);
  }

  /**
   * Agenda paginada, con filtros combinables por doctor, paciente, estado y
   * ventana temporal.
   *
   * Abierta a todo el personal, incluido ODONTOLOGO: la agenda de una clinica
   * es informacion operativa compartida —recepcion necesita ver la de todos los
   * doctores para encajar una cita, y un doctor la de sus colegas para derivar
   * o cubrir una ausencia—. Es lo contrario del caso de Pacientes, donde cada
   * ficha pertenece a una persona.
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  @Roles(
    RolUsuario.SUPERADMIN,
    RolUsuario.RECEPCIONISTA,
    RolUsuario.ODONTOLOGO,
    /*
      PACIENTE entra aqui desde el 2026-09-25, y el decorador NO es lo que lo
      hace seguro. @Roles solo decide quien puede LLAMAR; de que citas se trata
      lo decide el caso de uso, que para este rol impone `pacienteId` con la
      ficha resuelta desde el token y descarta la del query string. Sin esa
      segunda mitad, abrir el rol aqui habria expuesto la agenda de todos los
      pacientes (ASVS V4.1.3).
    */
    RolUsuario.PACIENTE,
  )
  async listar(
    @Query() query: ListarCitasQueryDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<PaginaRespuesta<CitaRespuesta>> {
    const pagina = await this.listarCitas.ejecutar(
      {
        doctorId: query.doctorId,
        pacienteId: query.pacienteId,
        estado: query.estado,
        desde: query.desde,
        hasta: query.hasta,
        pagina: query.pagina,
        tamanoPagina: query.tamanoPagina,
      },
      this.aSolicitante(usuario),
    );

    // Vacio, y sin consultar `triaje_sesiones`, para cualquier rol que no sea el
    // odontologo titular de la cita. Ver `VistaClinicaDeCitas`.
    const triajes = await this.vistaClinica.resumenesPara(
      pagina.items,
      this.aSolicitante(usuario),
    );

    const confirmaciones =
      usuario.rol !== RolUsuario.ODONTOLOGO
        ? await this.fichasConfirmadas.para(
            pagina.items,
            this.aSolicitante(usuario),
          )
        : undefined;
    const respuesta = aPaginaRespuesta(pagina, triajes, confirmaciones);
    if (
      usuario.rol === RolUsuario.RECEPCIONISTA ||
      usuario.rol === RolUsuario.SUPERADMIN
    ) {
      const datos = await this.presencial.datosPara(
        pagina.items.map((c) => c.id),
        this.aSolicitante(usuario),
      );
      return {
        ...respuesta,
        items: respuesta.items.map((c) => ({
          ...c,
          recepcion: datos.get(c.id),
        })),
      };
    }
    return respuesta;
  }

  /**
   * Prediccion de inasistencia de un paciente (Modulo 6, funcion 3).
   *
   * DEBE declararse ANTES de `@Get(':id')`. Nest resuelve por orden de
   * declaracion, y `riesgo-inasistencia` encajaria en `:id` — que ademas lo
   * rechazaria con un 400 de UUID invalido, un sintoma que no apunta a la
   * causa. Es la misma razon por la que `mi-perfil` va antes de `:id` en
   * Recepcionistas.
   *
   * Sin LLM: es estadistica sobre el historial de citas. Y es SOLO lectura —no
   * cancela, no bloquea, no escribe—: automatizar una consecuencia a partir de
   * un modelo de reglas sobre una muestra pequeña seria negar atencion por
   * estadistica.
   *
   * El PACIENTE queda fuera, y lo decide el caso de uso con un 403 explicativo
   * en vez de este decorador, para que el motivo viaje con el error.
   */
  @Get('riesgo-inasistencia/:pacienteId')
  @HttpCode(HttpStatus.OK)
  async riesgoDeInasistencia(
    @Param('pacienteId', new ParseUUIDPipe({ version: '4' }))
    pacienteId: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<RiesgoInasistencia> {
    return this.calcularRiesgo.ejecutar(pacienteId, this.aSolicitante(usuario));
  }

  /**
   * Cita concreta. Sin @Roles: la decision de quien puede verla la toma
   * ObtenerCitaUseCase. El paciente ve solo su cita; una ajena responde 404.
   */
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  async obtener(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<CitaRespuesta> {
    const cita = await this.obtenerCita.ejecutar(
      id,
      this.aSolicitante(usuario),
    );
    const triajes = await this.vistaClinica.resumenesPara(
      [cita],
      this.aSolicitante(usuario),
    );

    const confirmaciones =
      usuario.rol !== RolUsuario.ODONTOLOGO
        ? await this.fichasConfirmadas.para([cita], this.aSolicitante(usuario))
        : undefined;
    const respuesta = aCitaRespuesta(
      cita,
      triajes.get(cita.id),
      confirmaciones === undefined
        ? undefined
        : (confirmaciones.get(cita.id) ?? null),
    );
    if (
      usuario.rol === RolUsuario.RECEPCIONISTA ||
      usuario.rol === RolUsuario.SUPERADMIN
    ) {
      return {
        ...respuesta,
        recepcion: (
          await this.presencial.datosPara([cita.id], this.aSolicitante(usuario))
        ).get(cita.id),
      };
    }
    return respuesta;
  }

  /**
   * Avance por la maquina de estados, cancelacion incluida.
   *
   * Un unico endpoint para todas las transiciones: la regla que decide que es
   * legal depende del par (origen, destino), y esa tabla vive entera en el
   * dominio. Endpoints separados por estado repartirian la misma maquina por
   * cinco rutas.
   *
   * Abierto a todo el personal: el odontologo marca CHECKIN, EN_ATENCION y
   * COMPLETADA sobre sus propias citas durante la consulta.
   */
  @Patch(':id/estado')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA, RolUsuario.ODONTOLOGO)
  async cambiarEstado(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: CambiarEstadoCitaDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<CitaRespuesta> {
    const cita = await this.cambiarEstadoCita.ejecutar(
      id,
      { estado: dto.estado },
      this.aSolicitante(usuario),
    );

    return aCitaRespuesta(cita);
  }

  /**
   * Recepcion verifico el pago por QR: la reserva pasa a cita firme (RN-06, RN-07).
   *
   * CUERPO VACIO, Y ESO ES LA DECISION DE DISENO. No se envia el importe: el 30%
   * lo calcula el servidor desde el precio del tratamiento. Si viajara en el
   * cuerpo, confirmar una cita de 1.500 Bs declarando 1 Bs de adelanto seria una
   * peticion bien formada, y el ledger —inmutable— lo registraria como correcto
   * para siempre. Ver `AdelantoDeReserva`: la manipulacion queda INEXPRESABLE, no
   * prohibida.
   *
   * EXIGE LA CABECERA `Idempotency-Key` (RN-07). Un doble clic de recepcion, o el
   * reintento del navegador tras un timeout, llegan como dos peticiones
   * identicas; sin la clave, el paciente pagaria el adelanto dos veces en un
   * libro que no admite correcciones por UPDATE. Con ella, la segunda devuelve el
   * resultado de la primera sin escribir nada.
   *
   * ES 200 Y NO 201, aunque cree un asiento. Lo que la peticion cambia es el
   * estado de un recurso que ya existia —la cita—; el asiento es una consecuencia,
   * no el recurso que el cliente pidio crear. Y la repeticion devuelve TAMBIEN
   * 200, con `repetida: true` en el cuerpo: dos peticiones del mismo intento no
   * pueden diferir en el codigo de estado, o el cliente tendria que tratar el
   * reintento como un caso distinto, que es precisamente lo que RN-07 elimina.
   *
   * PATCH y no POST: modifica un recurso identificado, no crea uno nuevo bajo una
   * coleccion. Es el mismo verbo que `:id/estado`, y por la misma razon.
   */
  /**
   * El paciente avisa a recepcion de que ya pago el adelanto de SU reserva.
   * No cambia la cita: aparece en la campanita de recepcion, que verifica y
   * confirma por `PATCH :id/confirmacion-de-pago`. 3 por minuto: es un aviso,
   * no algo que tenga sentido repetir.
   */
  @Post(':id/aviso-de-pago')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(ThrottlerGuard, CsrfGuard)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Roles(RolUsuario.PACIENTE)
  async avisarPago(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<void> {
    await this.declararPago.ejecutar(id, this.aSolicitante(usuario));
  }

  @Patch(':id/confirmacion-de-pago')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  @Roles(RolUsuario.SUPERADMIN, RolUsuario.RECEPCIONISTA)
  async confirmarPagoDeReserva(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @ClaveDeIdempotencia() clave: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Body() dto: RevisionPagoDto,
  ): Promise<ConfirmacionRespuesta | CitaRespuesta> {
    if (dto?.decision === 'MANTENER_PENDIENTE') {
      await this.presencial.mantenerPendiente(
        id,
        dto.observacion,
        this.aSolicitante(usuario),
      );
      return this.obtener(id, usuario);
    }
    const confirmacion = await this.confirmarPago.ejecutar(
      { citaId: id, claveIdempotencia: clave },
      this.aSolicitante(usuario),
    );

    return aConfirmacionRespuesta(confirmacion);
  }

  /**
   * La identidad del token, con la forma que espera la capa de aplicacion.
   *
   * `usuario` nunca es undefined aqui: ningun metodo lleva @Publico, asi que
   * JwtAuthGuard ya lanzo 401 si no pudo resolverla.
   */
  private aSolicitante(usuario: UsuarioAutenticado): Solicitante {
    return { usuarioId: usuario.id, rol: usuario.rol };
  }
}
