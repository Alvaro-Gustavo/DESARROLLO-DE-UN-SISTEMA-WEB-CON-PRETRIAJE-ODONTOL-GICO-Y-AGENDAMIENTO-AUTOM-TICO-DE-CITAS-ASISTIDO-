import { Inject, Injectable } from '@nestjs/common';

import {
  NOTIFICADOR_PORT,
  NotificadorPort,
  TipoDeAviso,
} from '../../../../shared/domain/ports/notificador.port';
import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';
import {
  PERFIL_PACIENTE_REPOSITORY,
  PerfilPacientePort,
} from '../../../../shared/domain/ports/perfil-paciente.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Cita } from '../../domain/entities/cita.entity';
import {
  BeneficiarioNoDeclaradoError,
  PacienteSinPerfilError,
  ReservaParaOtroPacienteError,
  TriajeDeCitaNoEncontradoError,
} from '../../domain/errors/citas.errors';
import {
  CITA_REPOSITORY,
  CitaRepositoryPort,
} from '../../domain/ports/cita.repository.port';
import {
  TRIAJE_DE_CITA_PORT,
  TriajeDeCitaPort,
} from '../../domain/ports/triaje-de-cita.port';
import { EstadoCita } from '../../domain/value-objects/estado-cita.vo';
import { RangoHorario } from '../../domain/value-objects/rango-horario.vo';
import { RetencionDeReserva } from '../../domain/value-objects/retencion-de-reserva.vo';

export interface AgendarCitaComando {
  /**
   * Para quien es la cita.
   *
   * OPCIONAL desde la fase 4: un paciente no tiene por que enviar su propio
   * identificador, porque el token ya lo dice. Recepcion si debe declararlo, y la
   * ausencia se rechaza con `BeneficiarioNoDeclaradoError`.
   */
  readonly pacienteId?: string;
  readonly doctorId: string;
  readonly tipoTratamientoId: string;
  readonly triajeSesionId?: string;
  readonly fechaHoraInicio: string;
  readonly fechaHoraFin: string;
}

/**
 * Crea una cita, por dos caminos que comparten casi todo (RN-05, RF-07).
 *
 * UN SOLO CASO DE USO PARA LOS DOS CAMINOS, no dos. Lo que cambia entre recepcion
 * y el paciente son dos cosas —quien es el beneficiario y en que estado nace la
 * cita— sobre un flujo por lo demas identico: el mismo rango, el mismo EXCLUDE, la
 * misma traduccion de errores. Partirlo en `AgendarCita` y `ReservarCita`
 * duplicaria ese flujo para expresar una bifurcacion de dos ramas, y la segunda
 * copia se quedaria atras el dia que cambie algo del medio.
 *
 * Es ademas el criterio que ya sigue `ListarCitasUseCase`, que resuelve el alcance
 * segun el rol dentro del mismo caso de uso en vez de tener uno por rol.
 *
 *   | Quien       | Beneficiario              | Estado inicial            |
 *   |-------------|---------------------------|---------------------------|
 *   | Recepcion   | el declarado en el comando| AGENDADA (ya es firme)    |
 *   | PACIENTE    | IMPUESTO desde el token   | RESERVADA + retencion     |
 *
 * EL PACIENTE NO CREA UNA CITA FIRME, y es el punto de toda la fase: crea una
 * RETENCION. La franja queda ocupada —RESERVADA ocupa agenda, lo dice el predicado
 * del EXCLUDE— pero con fecha de caducidad, de modo que un hueco no se puede
 * bloquear indefinidamente sin pagar. Si naciera AGENDADA, el adelanto del 30% de
 * RN-06 dejaria de ser una barrera: cualquiera podria llenar la agenda gratis.
 */
@Injectable()
export class AgendarCitaUseCase {
  constructor(
    @Inject(CITA_REPOSITORY)
    private readonly citas: CitaRepositoryPort,
    @Inject(PERFIL_PACIENTE_REPOSITORY)
    private readonly perfilesDePaciente: PerfilPacientePort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    @Inject(TRIAJE_DE_CITA_PORT)
    private readonly triajes: TriajeDeCitaPort,
    @Inject(NOTIFICADOR_PORT)
    private readonly notificador: NotificadorPort,
  ) {}

  async ejecutar(
    comando: AgendarCitaComando,
    solicitante: Solicitante,
  ): Promise<Cita> {
    const rango = RangoHorario.crear(
      comando.fechaHoraInicio,
      comando.fechaHoraFin,
    );

    const esPaciente = solicitante.rol === RolUsuario.PACIENTE;
    const pacienteId = await this.resolverBeneficiario(comando, solicitante);

    if (comando.triajeSesionId !== undefined) {
      await this.comprobarTitularidadDelTriaje(
        comando.triajeSesionId,
        pacienteId,
        esPaciente,
      );
    }

    /*
      LA RETENCION SE CALCULA ANTES DE ESCRIBIR, y eso impone RN-03 de paso.

      `RetencionDeReserva.crear` rechaza una cita que empieza en menos de 2 h,
      porque no habria plazo de pago que no estuviera ya vencido. Asi que la
      anticipacion minima no se comprueba por separado: sale de la propia regla de
      retencion, y queda alineada con la frontera que la rejilla de disponibilidad
      usa para no ofertar el hueco.

      Recepcion NO pasa por aqui: puede agendar una cita para dentro de diez
      minutos, porque el paciente ya esta delante y no hay nada que retener.
    */
    const retencion = esPaciente
      ? RetencionDeReserva.crear(this.reloj.ahora(), rango.inicio)
      : undefined;

    const cita = await this.citas.crear({
      pacienteId,
      doctorId: comando.doctorId,
      tipoTratamientoId: comando.tipoTratamientoId,
      triajeSesionId: comando.triajeSesionId,
      rango,
      creadoPor: solicitante.usuarioId,
      ...(esPaciente
        ? {
            estado: EstadoCita.RESERVADA,
            reservaExpiraEn: (retencion as RetencionDeReserva).vence,
          }
        : {}),
    });

    /*
      «Cita Reservada - Pago Pendiente», SOLO en la reserva del paciente: es
      quien tiene que pagar el adelanto. Una cita que agenda recepcion nace
      firme y con el paciente delante o al telefono.
    */
    // Agendada por el consultorio: el paciente se entera en su campanita.
    await this.notificador.encolar(
      esPaciente
        ? { tipo: TipoDeAviso.RESERVA_REGISTRADA, citaId: cita.id }
        : {
            tipo: TipoDeAviso.CITA_AGENDADA,
            citaId: cita.id,
            actorRol: solicitante.rol,
          },
    );

    return cita;
  }

  /**
   * Para quien se crea la cita.
   *
   * EL `pacienteId` DEL PACIENTE SE IMPONE DESDE EL TOKEN, nunca se toma del
   * cuerpo. Es la misma garantia que `ListarCitasUseCase` aplica al filtro de un
   * listado, y aqui importa mas: alli un identificador ajeno solo habria devuelto
   * datos de otro —grave— mientras que aqui habria CREADO una cita a nombre de
   * otro, ocupando su agenda y comprometiendo un pago suyo.
   *
   * PERO SI SE ENVIA UNO AJENO, SE RECHAZA EN VEZ DE IGNORARLO. La asimetria con
   * el listado es deliberada y esta razonada en `ReservaParaOtroPacienteError`:
   * imponer al leer solo estrecha el resultado; imponer al escribir crearia una
   * cita distinta de la pedida, y el paciente la descubriria el dia que no se
   * presente a una cita que no sabia que tenia.
   *
   * EL CASO DEL TUTOR (RN-19, RN-20) NO ESTA AQUI, y es una ausencia consciente,
   * no un olvido. Un tutor que reserva para un menor a su cargo deberia poder
   * declarar el expediente del menor, y hoy esto lo rechazaria. Falta porque
   * `PerfilPacientePort` solo sabe resolver `usuario -> paciente` y el menor no
   * tiene usuario propio (`pacientes.usuario_id` es NULL desde la fase 1): haria
   * falta un metodo nuevo que resuelva «expedientes de los que este usuario es
   * responsable». Es la fase 8, y el enganche es exactamente esta funcion.
   * Mientras no exista, se falla CERRADO.
   */
  /**
   * El triaje vinculado tiene que ser del paciente de la cita.
   *
   * LA SESION ANONIMA SOLO LA VINCULA EL PERSONAL. Recepcion puede clasificar por
   * telefono antes de saber quien llama —`paciente_id` nulo— y agendar despues;
   * esa es la sesion de la persona que tiene delante. Un paciente no tiene ese
   * caso: su autotriaje siempre lleva su `pacienteId`, impuesto desde el token.
   * Dejarle vincular una anonima le permitiria adjuntar a su cita la orientacion
   * de otra persona.
   */
  private async comprobarTitularidadDelTriaje(
    triajeSesionId: string,
    pacienteId: string,
    esPaciente: boolean,
  ): Promise<void> {
    const sesion = await this.triajes.titularDeLaSesion(triajeSesionId);

    const valida =
      sesion !== null &&
      (sesion.pacienteId === pacienteId ||
        (sesion.pacienteId === null && !esPaciente));

    if (!valida) {
      throw new TriajeDeCitaNoEncontradoError();
    }
  }

  private async resolverBeneficiario(
    comando: AgendarCitaComando,
    solicitante: Solicitante,
  ): Promise<string> {
    if (solicitante.rol !== RolUsuario.PACIENTE) {
      if (
        comando.pacienteId === undefined ||
        comando.pacienteId.trim().length === 0
      ) {
        throw new BeneficiarioNoDeclaradoError();
      }

      return comando.pacienteId;
    }

    const propio = await this.perfilesDePaciente.resolverPacienteIdPorUsuario(
      solicitante.usuarioId,
    );

    if (propio === null) {
      throw new PacienteSinPerfilError();
    }

    if (comando.pacienteId !== undefined && comando.pacienteId !== propio) {
      throw new ReservaParaOtroPacienteError();
    }

    return propio;
  }
}
