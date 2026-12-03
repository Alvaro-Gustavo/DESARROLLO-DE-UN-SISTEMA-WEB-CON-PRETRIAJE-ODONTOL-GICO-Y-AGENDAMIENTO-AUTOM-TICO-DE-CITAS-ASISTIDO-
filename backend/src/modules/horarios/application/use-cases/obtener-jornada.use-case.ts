import { Inject, Injectable } from '@nestjs/common';

import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { JornadaSemanal } from '../../domain/entities/jornada-semanal.entity';
import { DoctorDeJornadaNoEncontradoError } from '../../domain/errors/horarios.errors';
import {
  HORARIO_REPOSITORY,
  HorarioRepositoryPort,
} from '../../domain/ports/horario.repository.port';
import {
  exigirDoctorPropio,
  exigirPuedeLeerJornada,
} from '../autorizacion-de-jornada';

/**
 * Consulta la jornada laboral de un profesional.
 *
 * Dos entradas, porque son dos preguntas distintas:
 *
 *   - `ejecutar(doctorId, ...)` para el personal que consulta a un colega.
 *   - `ejecutarParaPropio(...)` para el odontologo que consulta la suya, donde
 *     el doctor NUNCA viaja en la ruta y se resuelve desde el token.
 *
 * Que la segunda exista no es duplicacion: es lo que impide que un odontologo
 * lea la jornada de otro simplemente cambiando el identificador de la URL,
 * mismo criterio que `GET /doctores/mi-perfil`.
 *
 * Devuelve una jornada vacia cuando el doctor existe pero no tiene bandas: para
 * la agenda, "sin configurar" y "no atiende" significan lo mismo. Ver la nota de
 * `HorarioRepositoryPort.obtenerJornada`.
 */
@Injectable()
export class ObtenerJornadaUseCase {
  constructor(
    @Inject(HORARIO_REPOSITORY)
    private readonly horarios: HorarioRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
  ) {}

  /**
   * @param doctorId profesional consultado.
   * @param solicitante quien pide la operacion.
   * @returns su jornada semanal, vacia si no tiene tramos definidos.
   * @throws DoctorDeJornadaNoEncontradoError si el doctor no existe, o si el
   *   solicitante no es personal de la clinica.
   */
  async ejecutar(
    doctorId: string,
    solicitante: Solicitante,
  ): Promise<JornadaSemanal> {
    exigirPuedeLeerJornada(solicitante);

    // La existencia se comprueba de forma explicita porque la jornada vacia es
    // una respuesta valida: sin esto, consultar un doctor inexistente
    // devolveria 200 con una semana sin tramos, y quien lo llamara concluiria
    // que ese profesional existe y no atiende.
    if (!(await this.horarios.existeDoctor(doctorId))) {
      throw new DoctorDeJornadaNoEncontradoError();
    }

    return this.horarios.obtenerJornada(doctorId);
  }

  /**
   * Jornada del propio odontologo, resuelta desde el token.
   *
   * Devuelve TAMBIEN el `doctorId`, y no solo la jornada: la respuesta HTTP lo
   * incluye, y sin esto la capa de presentacion tendria que resolverlo por su
   * cuenta —repitiendo la consulta al perfil— o rellenarlo con el `usuarioId`
   * del token, que es un identificador de otra tabla y seria un dato falso.
   *
   * @throws DoctorSinPerfilError si la cuenta no tiene perfil de doctor.
   */
  async ejecutarParaPropio(
    solicitante: Solicitante,
  ): Promise<{ doctorId: string; jornada: JornadaSemanal }> {
    const doctorId = await exigirDoctorPropio(solicitante, this.perfiles);

    return {
      doctorId,
      jornada: await this.horarios.obtenerJornada(doctorId),
    };
  }
}
