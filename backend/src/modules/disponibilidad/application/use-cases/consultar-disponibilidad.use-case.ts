import { Inject, Injectable } from '@nestjs/common';

import { RELOJ, RelojPort } from '../../../../shared/domain/ports/reloj.port';
import {
  HORARIO_REPOSITORY,
  HorarioRepositoryPort,
} from '../../../horarios/domain/ports/horario.repository.port';
import {
  AGENDA_OCUPADA,
  AgendaOcupadaPort,
} from '../../domain/ports/agenda-ocupada.port';
import {
  DoctorDeDisponibilidadNoEncontradoError,
  VentanaDeDisponibilidadInvalidaError,
} from '../../domain/errors/disponibilidad.errors';
import {
  CalculadoraDeRejilla,
  DisponibilidadDelDia,
} from '../../domain/servicios/calculadora-de-rejilla';
import { FechaLocal } from '../../domain/value-objects/fecha-local.vo';

export interface ConsultaDeDisponibilidad {
  readonly pagoEnRecepcion?: boolean;
  readonly doctorId: string;
  readonly desde: FechaLocal;
  readonly hasta: FechaLocal;
  readonly duracionMinutos: number;
}

export interface RejillaDeDisponibilidad {
  readonly doctorId: string;
  /** Lo que de verdad ocupa cada hueco, tras redondear a bloques (RN-01). */
  readonly duracionEfectivaMinutos: number;
  readonly dias: readonly DisponibilidadDelDia[];
}

/**
 * Consulta de huecos ofertables de un profesional (RF-06, RN-01, RN-03, RN-04).
 *
 * Es el PRIMER endpoint de la cadena de reserva que el rol PACIENTE puede llamar,
 * y eso condiciona dos decisiones de este caso de uso:
 *
 *   1. No hay autorizacion por pertenencia. La disponibilidad de un profesional
 *      no es un dato de nadie: es la oferta del consultorio, lo mismo que un
 *      horario de apertura en la puerta. Cualquier rol autenticado la ve igual,
 *      y por eso aqui no hay un `exigirPuedeLeer...` como en las jornadas.
 *   2. Lo que NO se devuelve es lo importante. La respuesta dice que minutos
 *      estan libres y nunca de quien es la cita que ocupa el resto. Esa garantia
 *      no se vigila aqui: la impone `AgendaOcupadaPort`, que no puede devolver un
 *      paciente porque su tipo no lo tiene (ASVS V8.3.2).
 *
 * TRES COLABORADORES Y UNA SOLA PASADA. Jornada, excepciones y agenda ocupada se
 * leen en paralelo —son independientes— y el cruce lo hace una funcion pura. Esto
 * importa para RNF-09 (95% por debajo de 2 s): el coste es tres consultas por
 * ventana, no tres por dia.
 */
@Injectable()
export class ConsultarDisponibilidadUseCase {
  /**
   * Techo de dias por consulta.
   *
   * No contradice RN-04 —que dice que no hay tope de ANTICIPACION— sino que
   * limita el tamano de UNA respuesta. 62 dias son dos meses, que es lo que un
   * selector de fecha muestra como maximo, y mantiene la respuesta en un tamano
   * que no hay que paginar.
   */
  static readonly MAX_DIAS_VENTANA = 62;

  /**
   * Duracion por omision: un bloque.
   *
   * Es el minimo ofertable y la eleccion conservadora: con un bloque se ven todos
   * los inicios posibles, y el frontend puede estrechar la lista despues pidiendo
   * la duracion real del tratamiento.
   */
  static readonly DURACION_POR_OMISION_MINUTOS = 30;

  constructor(
    @Inject(HORARIO_REPOSITORY)
    private readonly horarios: HorarioRepositoryPort,
    @Inject(AGENDA_OCUPADA)
    private readonly agenda: AgendaOcupadaPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  async ejecutar(
    consulta: ConsultaDeDisponibilidad,
  ): Promise<RejillaDeDisponibilidad> {
    const dias = consulta.desde.diasHasta(consulta.hasta);

    if (dias < 0) {
      throw VentanaDeDisponibilidadInvalidaError.alReves();
    }
    if (dias + 1 > ConsultarDisponibilidadUseCase.MAX_DIAS_VENTANA) {
      throw VentanaDeDisponibilidadInvalidaError.demasiadoAncha(
        dias + 1,
        ConsultarDisponibilidadUseCase.MAX_DIAS_VENTANA,
      );
    }

    /*
      LA EXISTENCIA SE COMPRUEBA ANTES, no se deduce de una jornada vacia.

      `obtenerJornada` devuelve una jornada vacia tanto para el doctor que no
      configuro horario como para el identificador que no existe —lo documenta su
      puerto—, asi que sin esta comprobacion un UUID inventado recibiria un 200
      con la rejilla vacia. Para un formulario de reserva eso es peor que un 404:
      parece que el profesional existe y no atiende nunca.
    */
    if (!(await this.horarios.existeDoctor(consulta.doctorId))) {
      throw new DoctorDeDisponibilidadNoEncontradoError();
    }

    const [jornada, excepciones, ocupados] = await Promise.all([
      this.horarios.obtenerJornada(consulta.doctorId),
      this.horarios.listarExcepciones(consulta.doctorId, {
        desde: consulta.desde.aFechaUtc(),
        hasta: consulta.hasta.aFechaUtc(),
      }),
      this.agenda.tramosOcupados(
        consulta.doctorId,
        consulta.desde.inicioDelDia(),
        consulta.hasta.finDelDia(),
      ),
    ]);

    return {
      doctorId: consulta.doctorId,
      duracionEfectivaMinutos: CalculadoraDeRejilla.duracionEnBloques(
        consulta.duracionMinutos,
      ),
      dias: CalculadoraDeRejilla.calcular({
        jornada,
        excepciones,
        ocupados,
        desde: consulta.desde,
        hasta: consulta.hasta,
        duracionMinutos: consulta.duracionMinutos,
        ahora: this.reloj.ahora(),
        pagoEnRecepcion: consulta.pagoEnRecepcion,
      }),
    };
  }
}
