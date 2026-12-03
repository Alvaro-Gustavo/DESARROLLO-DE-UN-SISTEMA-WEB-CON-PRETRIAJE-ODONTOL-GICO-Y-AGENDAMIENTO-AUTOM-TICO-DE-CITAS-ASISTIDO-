import { Inject, Injectable } from '@nestjs/common';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { PiezaVigente } from '../../domain/entities/odontograma-pieza.entity';
import { FichaClinicaNoEncontradaError } from '../../domain/errors/fichas-clinicas.errors';
import {
  FICHA_CLINICA_REPOSITORY,
  FichaClinicaRepositoryPort,
} from '../../domain/ports/ficha-clinica.repository.port';
import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { resolverDoctorIdObligatorio } from '../resolver-doctor';
import { esAuditor, tieneAccesoClinico } from '../visibilidad';

/**
 * Odontograma vigente de un paciente: el estado actual de cada pieza, calculado
 * como la ultima anotacion de cada numero a lo largo de TODAS sus fichas.
 *
 * ES LA UNICA LECTURA DEL MODULO QUE CRUZA FICHAS DE DISTINTOS DOCTORES, y esa
 * asimetria frente al historial es deliberada, no un descuido:
 *
 *   - El historial (ListarHistorialClinicoUseCase) entrega diagnostico y notas,
 *     que son texto libre cifrado y dato de categoria especial. Ahi se aplica el
 *     COMMENT de la tabla al pie de la letra: cada doctor ve lo suyo.
 *   - El odontograma entrega el ESTADO ESTRUCTURAL de la dentadura: que piezas
 *     faltan, cuales estan obturadas, cuales tienen caries. Sin ese mapa
 *     consolidado no se puede planificar un tratamiento ni, literalmente, saber
 *     que piezas quedan en boca. Restringirlo por autor produciria odontogramas
 *     con huecos falsos —una pieza extraida por un colega apareceria como si
 *     nunca se hubiera tocado— y eso es un riesgo clinico, no una medida de
 *     privacidad.
 *
 * DONDE SE PONE EL LIMITE: la `observacion` de cada anotacion es texto libre y
 * viaja SIN cifrar en la columna. Es el unico campo del odontograma que puede
 * contener algo parecido a un diagnostico, asi que se entrega solo a quien
 * firmo esa anotacion concreta o al auditor. El resto del odontograma —numero,
 * estado y fecha— es visible para todo el personal clinico.
 *
 * NO SE PAGINA, y es la unica lectura del sistema que puede permitirselo: el
 * resultado tiene como maximo 32 filas porque hay 32 piezas permanentes. El
 * limite lo pone la anatomia, no una politica de la API.
 */
@Injectable()
export class ConsultarOdontogramaUseCase {
  constructor(
    @Inject(FICHA_CLINICA_REPOSITORY)
    private readonly fichas: FichaClinicaRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
  ) {}

  async ejecutar(
    pacienteId: string,
    solicitante: Solicitante,
  ): Promise<readonly PiezaVigente[]> {
    if (!tieneAccesoClinico(solicitante)) {
      throw new FichaClinicaNoEncontradaError();
    }

    const vigentes = await this.fichas.odontogramaVigente(pacienteId);

    if (esAuditor(solicitante)) {
      return vigentes;
    }

    // Un odontologo sin perfil de doctor dado de alta no pasa de aqui: la
    // comprobacion es la misma que en el resto del modulo y evita que una cuenta
    // a medio configurar reciba datos clinicos.
    const doctorId = await resolverDoctorIdObligatorio(
      this.perfiles,
      solicitante.usuarioId,
    );

    return vigentes.map((pieza) =>
      pieza.doctorId === doctorId
        ? pieza
        : { ...pieza, observacion: null },
    );
  }
}
