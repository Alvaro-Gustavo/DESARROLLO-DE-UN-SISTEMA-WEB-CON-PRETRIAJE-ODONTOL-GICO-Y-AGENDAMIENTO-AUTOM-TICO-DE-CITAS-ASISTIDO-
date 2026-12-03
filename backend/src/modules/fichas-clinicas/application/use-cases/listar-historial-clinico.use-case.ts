import { Inject, Injectable } from '@nestjs/common';

import {
  PaginaDe,
  TAMANO_PAGINA_MAXIMO,
} from '../../../../shared/domain/pagina';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { FichaClinicaNoEncontradaError } from '../../domain/errors/fichas-clinicas.errors';
import {
  FICHA_CLINICA_REPOSITORY,
  FichaClinicaRepositoryPort,
  type FichaConPiezas,
} from '../../domain/ports/ficha-clinica.repository.port';
import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { resolverDoctorIdObligatorio } from '../resolver-doctor';
import { esAuditor, tieneAccesoClinico } from '../visibilidad';

export interface ListarHistorialComando {
  readonly pacienteId: string;
  readonly pagina: number;
  readonly tamanoPagina: number;
}

/**
 * Historial clinico de un paciente, paginado y cronologico.
 *
 * EL FILTRO POR AUTOR NO LO ELIGE EL CLIENTE, lo impone este caso de uso segun
 * quien pregunta. Un odontologo recibe unicamente las fichas que el firmo; el
 * SUPERADMIN, todas. Si `doctorId` viajara en la query, bastaria con omitirlo
 * para leer el historial completo: la restriccion tiene que vivir donde el
 * cliente no llega.
 *
 * El resultado es una PAGINA y no una lista completa, por la misma razon que en
 * la agenda: un historial clinico crece sin techo y `?tamanoPagina=1000000`
 * obligaria al servidor a descifrar y serializar la tabla entera. Aqui el coste
 * es mayor que en otros listados, porque cada fila exige una operacion
 * criptografica.
 *
 * CADA FICHA LLEGA CON SU PROPIO ODONTOGRAMA —las anotaciones que se firmaron
 * en esa consulta—, no con el consolidado. Las observaciones en texto libre de
 * esas anotaciones viajan sin ocultar porque el filtro por autor ya garantiza
 * que todas son del solicitante (o que es el auditor): es exactamente la regla
 * que `ConsultarOdontogramaUseCase` aplica pieza a pieza.
 *
 * LIMITACION CLINICA CONOCIDA, anotada porque es una consecuencia real de seguir
 * el DDL al pie de la letra: un odontologo que atiende hoy a un paciente NO ve
 * lo que le diagnostico un colega la semana pasada. Clinicamente eso es un
 * problema —el historial completo es justo lo que necesita quien va a tratar—,
 * y la via que si le queda abierta es el odontograma consolidado, que si cruza
 * fichas de todos los doctores. Ampliar esta lectura al equipo tratante es una
 * decision de politica de acceso, no un cambio de codigo, y debe tomarse aparte.
 */
@Injectable()
export class ListarHistorialClinicoUseCase {
  constructor(
    @Inject(FICHA_CLINICA_REPOSITORY)
    private readonly fichas: FichaClinicaRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
  ) {}

  async ejecutar(
    comando: ListarHistorialComando,
    solicitante: Solicitante,
  ): Promise<PaginaDe<FichaConPiezas>> {
    // 404 y no 403, igual que en la lectura individual: confirmar que existe
    // historial para ese paciente ya seria confirmar que fue atendido.
    if (!tieneAccesoClinico(solicitante)) {
      throw new FichaClinicaNoEncontradaError();
    }

    const doctorId = esAuditor(solicitante)
      ? undefined
      : await resolverDoctorIdObligatorio(
          this.perfiles,
          solicitante.usuarioId,
        );

    // Se vuelve a acotar aqui aunque el DTO ya declare el techo, igual que en
    // ListarCitasUseCase: este caso de uso tambien se invoca desde codigo que no
    // pasa por un DTO, y es el ultimo punto donde la garantia se sostiene.
    const tamanoPagina = Math.min(
      Math.max(1, Math.trunc(comando.tamanoPagina)),
      TAMANO_PAGINA_MAXIMO,
    );

    return this.fichas.listarHistorial({
      pacienteId: comando.pacienteId,
      doctorId,
      pagina: Math.max(1, Math.trunc(comando.pagina)),
      tamanoPagina,
    });
  }
}
