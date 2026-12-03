import { Inject, Injectable } from '@nestjs/common';

import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import {
  BandaDeDia,
  JornadaSemanal,
} from '../../domain/entities/jornada-semanal.entity';
import { DoctorDeJornadaNoEncontradoError } from '../../domain/errors/horarios.errors';
import {
  HORARIO_REPOSITORY,
  HorarioRepositoryPort,
} from '../../domain/ports/horario.repository.port';
import { BandaHoraria } from '../../domain/value-objects/banda-horaria.vo';
import { DiaSemana } from '../../domain/value-objects/dia-semana.vo';
import { exigirPuedeModificarJornada } from '../autorizacion-de-jornada';

/** Un tramo tal y como llega del cliente: dia y horas en formato `HH:MM`. */
export interface BandaSolicitada {
  readonly dia: DiaSemana;
  readonly horaInicio: string;
  readonly horaFin: string;
}

export interface DefinirJornadaComando {
  readonly doctorId: string;
  readonly bandas: readonly BandaSolicitada[];
}

/**
 * Define la jornada laboral semanal de un profesional (RN-02, RF-18).
 *
 * REEMPLAZA la jornada completa; no anade ni quita tramos sueltos. El porque
 * esta en la nota de `JornadaSemanal`: la invariante de no solapamiento es del
 * conjunto, y un reemplazo atomico es la unica forma de no dejar la semana
 * inconsistente a mitad de camino.
 *
 * Enviar una lista VACIA es valido y significa "este profesional no atiende":
 * borra su jornada. No se trata como un error porque es exactamente lo que hace
 * falta al dar de baja temporalmente a un odontologo, y obligar a inventar otro
 * endpoint para eso duplicaria la operacion.
 *
 * ORDEN DE LAS COMPROBACIONES, que no es casual:
 *
 *   1. Autorizacion, antes que nada. Un solicitante sin permiso no debe poder
 *      distinguir "no autorizado" de "datos invalidos": si validaramos primero,
 *      los mensajes de error revelarian que el doctor existe.
 *   2. Existencia del doctor. Antes de validar las bandas, porque un 404 sobre
 *      el profesional es mas accionable que un error sobre horas que nunca se
 *      van a guardar.
 *   3. Construccion del agregado, que valida formato y solapamiento. Falla
 *      ANTES de abrir la transaccion que borra la jornada anterior.
 */
@Injectable()
export class DefinirJornadaUseCase {
  constructor(
    @Inject(HORARIO_REPOSITORY)
    private readonly horarios: HorarioRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
  ) {}

  /**
   * @param comando doctor afectado y sus tramos de atencion.
   * @param solicitante quien pide la operacion, resuelto desde el token.
   * @returns la jornada tal y como quedo persistida.
   * @throws DoctorDeJornadaNoEncontradoError si el doctor no existe o el
   *   solicitante no tiene por que saber que existe.
   * @throws JornadaAjenaNoModificableError si es personal pero no titular ni
   *   administrador.
   * @throws BandasSolapadasError si dos tramos del mismo dia se cruzan.
   * @throws ValorInvalidoError si una hora no encaja en la rejilla de 30 min.
   */
  async ejecutar(
    comando: DefinirJornadaComando,
    solicitante: Solicitante,
  ): Promise<JornadaSemanal> {
    await exigirPuedeModificarJornada(
      comando.doctorId,
      solicitante,
      this.perfiles,
    );

    if (!(await this.horarios.existeDoctor(comando.doctorId))) {
      throw new DoctorDeJornadaNoEncontradoError();
    }

    const bandas: readonly BandaDeDia[] = comando.bandas.map(
      ({ dia, horaInicio, horaFin }) => ({
        dia,
        banda: BandaHoraria.desdeHHMM(horaInicio, horaFin),
      }),
    );

    return this.horarios.reemplazarJornada(
      comando.doctorId,
      JornadaSemanal.crear(bandas),
    );
  }
}
