import { Inject, Injectable } from '@nestjs/common';

import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import {
  DatosNuevaExcepcion,
  ExcepcionHorario,
} from '../../domain/entities/excepcion-horario.entity';
import { DoctorDeJornadaNoEncontradoError } from '../../domain/errors/horarios.errors';
import {
  HORARIO_REPOSITORY,
  HorarioRepositoryPort,
} from '../../domain/ports/horario.repository.port';
import { BandaHoraria } from '../../domain/value-objects/banda-horaria.vo';
import { exigirPuedeGestionarExcepciones } from '../autorizacion-de-jornada';

export interface RegistrarExcepcionComando {
  readonly doctorId: string;
  /** Fecha de calendario en formato `YYYY-MM-DD`. */
  readonly fecha: string;
  /** `false` cierra la agenda de ese dia; `true` la abre de forma extraordinaria. */
  readonly disponible: boolean;
  /** Ambas o ninguna. Ausentes, la excepcion abarca el dia completo. */
  readonly horaInicio?: string;
  readonly horaFin?: string;
  readonly motivo?: string;
}

/**
 * Registra una desviacion de la jornada semanal para una fecha concreta (RN-02).
 *
 * Cubre vacaciones, feriados, bajas y el sabado que el profesional si atiende.
 * El detalle de la semantica —cierre frente a apertura, dia completo frente a
 * tramo— esta en la nota de `ExcepcionHorario`.
 *
 * ABIERTO A RECEPCION, a diferencia de la jornada semanal. El motivo esta en
 * `exigirPuedeGestionarExcepciones`: cuando el odontologo avisa por telefono de
 * que esta enfermo, alguien tiene que cerrar su agenda antes de que un paciente
 * reserve un hueco que nadie va a atender.
 */
@Injectable()
export class RegistrarExcepcionUseCase {
  constructor(
    @Inject(HORARIO_REPOSITORY)
    private readonly horarios: HorarioRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
  ) {}

  /**
   * @param comando doctor, fecha, sentido de la excepcion y tramo opcional.
   * @param solicitante quien pide la operacion; queda como `registradoPor`.
   * @returns la excepcion persistida, ya identificada.
   * @throws DoctorDeJornadaNoEncontradoError si el doctor no existe o el
   *   solicitante no tiene por que saber que existe.
   * @throws JornadaAjenaNoModificableError si un odontologo intenta gestionar
   *   las excepciones de un colega.
   * @throws AperturaSinTramoError si abre el dia sin indicar la franja.
   * @throws ValorInvalidoError si la fecha o las horas son invalidas.
   */
  async ejecutar(
    comando: RegistrarExcepcionComando,
    solicitante: Solicitante,
  ): Promise<ExcepcionHorario> {
    await exigirPuedeGestionarExcepciones(
      comando.doctorId,
      solicitante,
      this.perfiles,
    );

    if (!(await this.horarios.existeDoctor(comando.doctorId))) {
      throw new DoctorDeJornadaNoEncontradoError();
    }

    const datos: DatosNuevaExcepcion = {
      doctorId: comando.doctorId,
      fecha: fechaDeCalendario(comando.fecha),
      disponible: comando.disponible,
      tramo: tramoDe(comando),
      motivo: comando.motivo,
      // Nunca del cuerpo de la peticion: es el rastro de quien cerro o abrio
      // ese dia, y dejar que el cliente lo enviara permitiria atribuirselo a
      // otro empleado. Mismo argumento que `creadoPor` en Citas.
      registradoPor: solicitante.usuarioId,
    };

    // Valida ANTES de escribir, para que un error de datos no llegue a la base
    // como un 23514 opaco.
    ExcepcionHorario.validarAlta(datos);

    return this.horarios.crearExcepcion(datos);
  }
}

/**
 * Convierte `YYYY-MM-DD` en la fecha de calendario correspondiente.
 *
 * Se construye a MEDIANOCHE UTC a proposito. La columna es `DATE`, sin hora ni
 * zona: representa un dia del calendario del consultorio, no un instante. Si se
 * construyera con `new Date('2026-10-05')` interpretado en la zona local del
 * servidor, un despliegue al oeste de UTC guardaria el dia anterior, y el cierre
 * de una agenda caeria en la fecha equivocada.
 */
const fechaDeCalendario = (texto: string): Date =>
  new Date(`${texto}T00:00:00Z`);

/**
 * Construye el tramo de la excepcion, o lo deja ausente.
 *
 * Una sola de las dos horas es un dato incompleto que no describe ningun
 * intervalo, y el CHECK `chk_excepcion_tramo_completo` lo rechazaria. Se trata
 * aqui como ausencia de tramo en vez de lanzar: el DTO ya exige que vengan las
 * dos o ninguna, de modo que este camino solo se alcanza desde un consumidor
 * interno, y para la base "una sola hora" y "ninguna hora" significan lo mismo.
 */
const tramoDe = (
  comando: RegistrarExcepcionComando,
): BandaHoraria | undefined =>
  comando.horaInicio !== undefined && comando.horaFin !== undefined
    ? BandaHoraria.desdeHHMM(comando.horaInicio, comando.horaFin)
    : undefined;
