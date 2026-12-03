import { Inject, Injectable } from '@nestjs/common';

import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';

import { Solicitante } from '../../../../shared/domain/solicitante';
import { OdontogramaPieza } from '../../domain/entities/odontograma-pieza.entity';
import {
  FichaClinicaNoEncontradaError,
  FirmaClinicaNoPermitidaError,
  PeriodoDeEdicionExpiradoError,
} from '../../domain/errors/fichas-clinicas.errors';
import {
  FICHA_CLINICA_REPOSITORY,
  FichaClinicaRepositoryPort,
} from '../../domain/ports/ficha-clinica.repository.port';
import {
  PERFIL_DOCTOR_REPOSITORY,
  PerfilDoctorPort,
} from '../../../../shared/domain/ports/perfil-doctor.port';
import { EstadoPieza } from '../../domain/value-objects/estado-pieza.vo';
import { NumeroPieza } from '../../domain/value-objects/numero-pieza.vo';
import { resolverDoctorIdObligatorio } from '../resolver-doctor';
import { puedeFirmarActoClinico } from '../visibilidad';

export interface RegistrarEstadoPiezaComando {
  readonly fichaClinicaId: string;
  readonly numeroPieza: number;
  readonly estado: EstadoPieza;
  readonly observacion: string | null;
}

/**
 * Anota el estado de una pieza dental dentro de una ficha.
 *
 * "GESTIONAR EL ESTADO DE LAS PIEZAS" AQUI SIGNIFICA ANADIR, NUNCA SOBRESCRIBIR.
 * El planteamiento natural de este caso de uso seria un upsert por
 * (ficha, pieza): si la pieza 11 ya esta anotada, actualizarla. Se descarto por
 * dos motivos independientes, y conviene que consten los dos:
 *
 *   1. CLINICO. Que la pieza 11 estuviera CARIES en marzo y OBTURADA en junio es
 *      el historial. Sobrescribir la fila no actualiza un estado, borra la
 *      evidencia de que hubo caries y de que se trato.
 *   2. DE CONCURRENCIA. Un upsert en la aplicacion es un SELECT seguido de un
 *      INSERT o un UPDATE, y entre ambos cabe otra peticion — la misma ventana
 *      de carrera que el modulo de Citas cerro delegando en el EXCLUDE de
 *      PostgreSQL. Reintroducirla aqui, ademas resolviendola peor, seria
 *      incoherente con esa decision. Al ser siempre INSERT, el problema no
 *      existe: dos anotaciones simultaneas de la misma pieza son dos filas, y la
 *      ultima por `registrado_en` gana. Ninguna se pierde.
 *
 * Por eso `odontograma_piezas` no lleva UNIQUE (ficha_clinica_id, numero_pieza):
 * no falta, sobra.
 *
 * AISLAMIENTO: un odontologo solo anota sobre fichas que el firmo. Escribir en
 * la ficha de un colega equivaldria a poner un hallazgo clinico en su boca, y en
 * una tabla que no admite correccion.
 */
@Injectable()
export class RegistrarEstadoPiezaUseCase {
  constructor(
    @Inject(FICHA_CLINICA_REPOSITORY)
    private readonly fichas: FichaClinicaRepositoryPort,
    @Inject(PERFIL_DOCTOR_REPOSITORY)
    private readonly perfiles: PerfilDoctorPort,
    @Inject(RELOJ)
    private readonly reloj: RelojPort,
  ) {}

  async ejecutar(
    comando: RegistrarEstadoPiezaComando,
    solicitante: Solicitante,
  ): Promise<OdontogramaPieza> {
    if (!puedeFirmarActoClinico(solicitante)) {
      throw new FirmaClinicaNoPermitidaError();
    }

    // El value object valida la notacion FDI y lanza NumeroPiezaFdiInvalidoError,
    // que el filtro global traduce a 400. Falla antes de abrir transaccion y con
    // un mensaje que nombra los cuadrantes validos, a diferencia del CHECK de la
    // base, que solo diria que la restriccion se violo.
    const numeroPieza = NumeroPieza.crear(comando.numeroPieza);

    const doctorId = await resolverDoctorIdObligatorio(
      this.perfiles,
      solicitante.usuarioId,
    );

    const ficha = await this.fichas.buscarPorId(comando.fichaClinicaId);

    // Mismo 404 para "no existe" y "es de otro doctor": ver ObtenerFichaClinicaUseCase.
    if (ficha === null || !ficha.esDelDoctor(doctorId)) {
      throw new FichaClinicaNoEncontradaError();
    }

    // Cerrojo de 24 horas. Va DESPUES de la pertenencia: a quien no es el
    // autor se le sigue respondiendo 404, sin revelarle la edad de la ficha.
    if (!ficha.admiteAnotacionesEn(this.reloj.ahora())) {
      throw new PeriodoDeEdicionExpiradoError();
    }

    return this.fichas.agregarPieza({
      fichaClinicaId: ficha.id,
      numeroPieza,
      estado: comando.estado,
      observacion: comando.observacion,
    });
  }
}
