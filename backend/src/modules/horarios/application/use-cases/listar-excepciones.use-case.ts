import { Inject, Injectable } from '@nestjs/common';

import { ValorInvalidoError } from '../../../../shared/domain/errors/domain.error';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { ExcepcionHorario } from '../../domain/entities/excepcion-horario.entity';
import { DoctorDeJornadaNoEncontradoError } from '../../domain/errors/horarios.errors';
import {
  HORARIO_REPOSITORY,
  HorarioRepositoryPort,
} from '../../domain/ports/horario.repository.port';
import { exigirPuedeLeerJornada } from '../autorizacion-de-jornada';

export interface ListarExcepcionesComando {
  readonly doctorId: string;
  /** `YYYY-MM-DD`, inclusivo. */
  readonly desde: string;
  /** `YYYY-MM-DD`, inclusivo. */
  readonly hasta: string;
}

/**
 * Excepciones de calendario de un profesional en una ventana de fechas.
 *
 * LA VENTANA ES OBLIGATORIA, no un filtro opcional. Un listado sin acotar
 * crecería sin límite con los años y devolvería vacaciones de 2026 a quien está
 * mirando la agenda de la semana que viene. Quien consulta esto siempre lo hace
 * para un periodo concreto: el calendario de un mes, o el rango sobre el que se
 * va a generar la rejilla de disponibilidad.
 */
@Injectable()
export class ListarExcepcionesUseCase {
  /**
   * Tope de la ventana, en dias.
   *
   * Un ano y un dia: cubre el caso real mas amplio —planificar vacaciones del
   * ejercicio completo— sin dejar que una peticion barra el historico entero.
   * Es el mismo criterio que el techo de paginacion del resto de listados.
   */
  static readonly MAX_DIAS_VENTANA = 366;

  private static readonly MS_POR_DIA = 86_400_000;

  constructor(
    @Inject(HORARIO_REPOSITORY)
    private readonly horarios: HorarioRepositoryPort,
  ) {}

  /**
   * @param comando doctor y ventana de fechas, ambos extremos inclusivos.
   * @param solicitante quien pide la operacion.
   * @returns las excepciones ordenadas por fecha ascendente.
   * @throws DoctorDeJornadaNoEncontradoError si el doctor no existe, o si el
   *   solicitante no es personal de la clinica.
   * @throws ValorInvalidoError si la ventana esta invertida o excede el tope.
   */
  async ejecutar(
    comando: ListarExcepcionesComando,
    solicitante: Solicitante,
  ): Promise<readonly ExcepcionHorario[]> {
    exigirPuedeLeerJornada(solicitante);

    if (!(await this.horarios.existeDoctor(comando.doctorId))) {
      throw new DoctorDeJornadaNoEncontradoError();
    }

    const desde = new Date(`${comando.desde}T00:00:00Z`);
    const hasta = new Date(`${comando.hasta}T00:00:00Z`);

    if (Number.isNaN(desde.getTime()) || Number.isNaN(hasta.getTime())) {
      throw new ValorInvalidoError('Las fechas de la ventana no son validas');
    }
    if (hasta.getTime() < desde.getTime()) {
      throw new ValorInvalidoError(
        'La fecha final de la ventana es anterior a la inicial',
      );
    }

    const dias =
      (hasta.getTime() - desde.getTime()) /
        ListarExcepcionesUseCase.MS_POR_DIA +
      1;

    if (dias > ListarExcepcionesUseCase.MAX_DIAS_VENTANA) {
      throw new ValorInvalidoError(
        `La ventana no puede exceder ${ListarExcepcionesUseCase.MAX_DIAS_VENTANA} dias`,
      );
    }

    return this.horarios.listarExcepciones(comando.doctorId, { desde, hasta });
  }
}
