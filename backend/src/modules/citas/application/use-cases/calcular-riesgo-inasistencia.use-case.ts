import { Inject, Injectable } from '@nestjs/common';

import { RolUsuario } from '../../../auth/domain/entities/usuario.entity';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { AccesoAlRiesgoNoPermitidoError } from '../../domain/errors/citas.errors';
import {
  CITA_REPOSITORY,
  CitaRepositoryPort,
} from '../../domain/ports/cita.repository.port';
import {
  calcularRiesgoInasistencia,
  type RiesgoInasistencia,
} from '../../domain/riesgo-inasistencia';

/**
 * Prediccion de inasistencia de un paciente (Modulo 6, funcion 3).
 *
 * QUIEN PUEDE PEDIRLA, Y POR QUE NO EL PACIENTE
 *
 * SUPERADMIN, RECEPCIONISTA y ODONTOLOGO: son quienes gestionan la agenda y
 * pueden actuar sobre el resultado —confirmar por telefono, sobreagendar, pedir
 * una señal—. El PACIENTE queda fuera a proposito, y no por secreto: mostrarle
 * "tiene un 70% de probabilidad de no venir" es un juicio sobre su conducta que
 * no puede corregir ni rebatir, y que no le ayuda a asistir.
 *
 * ES UNA LECTURA, NO UNA DECISION. El caso de uso devuelve un score con su
 * confianza y sus factores; no cancela citas, no bloquea agendamientos y no
 * escribe nada. Automatizar una consecuencia a partir de un modelo de reglas
 * sobre una muestra pequeña seria negar atencion por estadistica.
 */
@Injectable()
export class CalcularRiesgoInasistenciaUseCase {
  /**
   * Techo de lectura del historial.
   *
   * No es paginacion: es el punto a partir del cual mas datos no mejoran la
   * prediccion. Las citas de hace años pesan poco en la tasa y nada en la
   * recencia, y traer 400 filas para calcular dos cocientes es trabajo tirado.
   */
  private static readonly MAX_CITAS_HISTORICAS = 50;

  private static readonly ROLES_CON_ACCESO: readonly RolUsuario[] = [
    RolUsuario.SUPERADMIN,
    RolUsuario.RECEPCIONISTA,
    RolUsuario.ODONTOLOGO,
  ];

  constructor(
    @Inject(CITA_REPOSITORY)
    private readonly citas: CitaRepositoryPort,
  ) {}

  async ejecutar(
    pacienteId: string,
    solicitante: Solicitante,
  ): Promise<RiesgoInasistencia> {
    if (
      !CalcularRiesgoInasistenciaUseCase.ROLES_CON_ACCESO.includes(
        solicitante.rol,
      )
    ) {
      throw new AccesoAlRiesgoNoPermitidoError();
    }

    const historial = await this.citas.historialDeAsistencia(
      pacienteId,
      CalcularRiesgoInasistenciaUseCase.MAX_CITAS_HISTORICAS,
    );

    /*
      No se comprueba que el paciente exista, y es deliberado: un identificador
      inexistente devuelve historial vacio, y el historial vacio ya tiene una
      respuesta honesta —confianza INSUFICIENTE—. Añadir un 404 aqui convertiria
      este endpoint en un oraculo de existencia de pacientes para cualquier rol
      del personal, que es informacion que no necesita para gestionar la agenda.
    */
    return calcularRiesgoInasistencia(historial);
  }
}
