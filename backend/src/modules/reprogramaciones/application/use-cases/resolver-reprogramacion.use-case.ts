import { Inject, Injectable } from '@nestjs/common';

import {
  NOTIFICADOR_PORT,
  NotificadorPort,
  TipoDeAviso,
} from '../../../../shared/domain/ports/notificador.port';
import { Solicitante } from '../../../../shared/domain/solicitante';
import { RangoHorario } from '../../../citas/domain/value-objects/rango-horario.vo';
import {
  CitaNoReprogramableError,
  FranjaNuevaNoDeclaradaError,
  LimiteDeReprogramacionesAlcanzadoError,
  SolicitudDeReprogramacionNoEncontradaError,
} from '../../domain/errors/reprogramaciones.errors';
import {
  CitaParaMover,
  DecisionDeResolucion,
  ResultadoDeResolucion,
  SOLICITUD_REPROGRAMACION_REPOSITORY,
  SolicitudReprogramacionRepositoryPort,
} from '../../domain/ports/solicitud-reprogramacion.repository.port';
import { ObservacionDeResolucion } from '../../domain/value-objects/observacion-de-resolucion.vo';
import {
  MotivoDeAplicacion,
  MotivoDeRechazo,
  PoliticaDeReprogramacion,
} from '../../domain/value-objects/politica-de-reprogramacion';
import { puedeResolverReprogramacion } from '../visibilidad';

export interface ResolverReprogramacionComando {
  readonly solicitudId: string;
  /** `'APROBADA'` o `'RECHAZADA'`. Se valida aqui, no en el DTO. */
  readonly decision: string;
  /** Solo al aprobar: inicio de la franja acordada, en ISO 8601. */
  readonly fechaHoraInicio?: string;
  readonly observacion?: unknown;
}

/**
 * Recepcion resuelve el tramite: lo aprueba moviendo la cita, o lo rechaza
 * (RN-12, RN-13).
 *
 * ────────────────────────────────────────────────────────────────────────────
 * APROBAR CREA UNA CITA NUEVA; NO MUEVE LA FECHA DE LA QUE HAY
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Es la decision estructural de esta mitad de la fase, y no es una eleccion
 * libre: la fase 1 la tomo y dejo tres estructuras que solo tienen sentido asi.
 *
 *   `citas.cita_origen_id`        «cita de la que esta procede por
 *                                 reprogramacion. Permite seguir el traslado del
 *                                 adelanto por la cadena completa sin
 *                                 recalcularlo.»
 *   `solicitudes.cita_nueva_id`   la cita que la aprobacion produjo.
 *   `chk_cita_nueva_distinta`     CHECK que exige que no sea la misma cita.
 *
 * Un `UPDATE` de `fecha_hora_inicio` sobre la cita existente habria dejado esas
 * tres muertas para siempre y, sobre todo, habria **borrado la hora original**:
 * `citas` admite UPDATE, asi que la pregunta «¿a que hora era antes?» dejaria de
 * tener respuesta. Para una regla cuyo enunciado empieza por «trazable», eso es
 * perder justo lo que se pedia.
 *
 * El precio de la cadena esta anotado en `reprogramaciones.errors.ts`: la cita de
 * origen queda CANCELADA, y una cancelada con adelanto pagado detras es
 * indistinguible de una cancelacion normal mientras no se mire si tiene sucesora.
 * Importa cuando se escriban los reembolsos.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * EL PLAZO DE 24 h NO SE REVALIDA, el estado y el limite SI
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Ver `PoliticaDeReprogramacion.evaluarAplicacion`: el plazo gobierna la peticion
 * del paciente, no la ejecucion del consultorio, y aplicarlo aqui mataria por
 * demora propia los tramites que el paciente presento a tiempo.
 */
@Injectable()
export class ResolverReprogramacionUseCase {
  constructor(
    @Inject(SOLICITUD_REPROGRAMACION_REPOSITORY)
    private readonly solicitudes: SolicitudReprogramacionRepositoryPort,
    @Inject(NOTIFICADOR_PORT)
    private readonly notificador: NotificadorPort,
  ) {}

  /**
   * La misma resolucion, identificando el tramite por su CITA
   * (`POST /citas/:id/reprogramar/resolver`). Solo traduce cita -> solicitud
   * pendiente y delega: todas las reglas siguen en `ejecutar`.
   *
   * El rol se comprueba ANTES de buscar, igual que en `ejecutar`, para que un
   * rol sin permiso no pueda usar la respuesta como oraculo de que citas tienen
   * un tramite abierto.
   */
  async ejecutarPorCita(
    citaId: string,
    comando: Omit<ResolverReprogramacionComando, 'solicitudId'>,
    solicitante: Solicitante,
  ): Promise<ResultadoDeResolucion> {
    if (!puedeResolverReprogramacion(solicitante.rol)) {
      throw new SolicitudDeReprogramacionNoEncontradaError();
    }

    const solicitudId =
      await this.solicitudes.buscarSolicitudPendienteDeCita(citaId);

    if (solicitudId === null) {
      throw new SolicitudDeReprogramacionNoEncontradaError();
    }

    return this.ejecutar({ ...comando, solicitudId }, solicitante);
  }

  async ejecutar(
    comando: ResolverReprogramacionComando,
    solicitante: Solicitante,
  ): Promise<ResultadoDeResolucion> {
    if (!puedeResolverReprogramacion(solicitante.rol)) {
      throw new SolicitudDeReprogramacionNoEncontradaError();
    }

    const cita = await this.solicitudes.buscarCitaDeSolicitudPendiente(
      comando.solicitudId,
    );

    /*
      NULL CUBRE DOS CASOS Y LOS DOS SON 404: la solicitud no existe, o existe y
      ya no esta pendiente. No se distinguen porque para quien pregunta la
      respuesta practica es la misma —no hay nada que resolver ahi— y porque la
      distincion real le llega mejor recargando la bandeja, donde vera quien la
      resolvio y como.

      OJO: esto NO es la guarda de concurrencia. Entre esta lectura y la escritura
      cabe otra resolucion; la guarda de verdad es el `estado = 'PENDIENTE'` en el
      WHERE del UPDATE, dentro de la transaccion. Esto solo convierte el caso
      comun —abrir una solicitud que un compañero ya cerro— en un 404 limpio.
    */
    if (cita === null) {
      throw new SolicitudDeReprogramacionNoEncontradaError();
    }

    const decision = this.construirDecision(comando, cita);

    /*
      SE REVALIDA ANTES DE ESCRIBIR, Y SOLO AL APROBAR.

      Un rechazo no toca la cita, asi que no le afecta ni el estado ni el limite:
      una cita cancelada o que ya se movio dos veces puede —y debe— poder recibir
      un «no» con su explicacion. Exigirle la politica convertiria esos tramites en
      irresolubles, y se quedarian PENDIENTES para siempre bloqueando el indice
      unico parcial, de modo que el paciente no podria ni volver a solicitar.
    */
    if (decision.tipo === 'APROBADA') {
      const veredicto = PoliticaDeReprogramacion.evaluarAplicacion(cita);

      if (!veredicto.permitida) {
        throw ResolverReprogramacionUseCase.errorDe(veredicto.motivo, cita);
      }
    }

    const resultado = await this.solicitudes.resolver({
      solicitudId: comando.solicitudId,
      resueltoPor: solicitante.usuarioId,
      decision,
    });

    /*
      AL PACIENTE, en los dos sentidos. Aprobada: el aviso cuelga de la cita
      NUEVA, que es la que tiene la fecha que le importa. Rechazada: de la
      original, que sigue en pie.
    */
    await this.notificador.encolar(
      resultado.citaNuevaId !== null
        ? {
            tipo: TipoDeAviso.REPROGRAMACION_APLICADA,
            citaId: resultado.citaNuevaId,
          }
        : {
            tipo: TipoDeAviso.REPROGRAMACION_RECHAZADA,
            citaId: resultado.solicitud.citaId,
          },
    );

    return resultado;
  }

  /**
   * Valida el cuerpo y lo convierte en la decision tipada.
   *
   * LA DURACION SALE DE LA CITA ORIGINAL, NO DEL CLIENTE. Solo se recibe la hora
   * de inicio. Es la diferencia con `AgendarCitaUseCase`, donde el cliente envia
   * las dos, y la razon es que aqui la cita YA EXISTE: su duracion la fijo el
   * tratamiento al agendarla. Aceptar un fin distinto permitiria convertir una
   * limpieza de 30 min en una de 3 h al reprogramarla, sin pasar por el catalogo
   * ni por el precio — una via lateral para ocupar la agenda del odontologo.
   *
   * Reprogramar es mover, no renegociar.
   */
  private construirDecision(
    comando: ResolverReprogramacionComando,
    cita: CitaParaMover,
  ): DecisionDeResolucion {
    if (comando.decision === 'RECHAZADA') {
      return {
        tipo: 'RECHAZADA',
        observacion: ObservacionDeResolucion.exigida(comando.observacion),
      };
    }

    if (comando.decision !== 'APROBADA') {
      // No es un error de dominio con clase propia: es un valor que no pertenece
      // al enum, y el DTO ya lo acota. Esta rama cubre la invocacion directa.
      throw new FranjaNuevaNoDeclaradaError();
    }

    if (
      comando.fechaHoraInicio === undefined ||
      comando.fechaHoraInicio.trim().length === 0
    ) {
      throw new FranjaNuevaNoDeclaradaError();
    }

    const duracionMs = cita.fin.getTime() - cita.inicio.getTime();
    const inicio = new Date(comando.fechaHoraInicio);

    if (Number.isNaN(inicio.getTime())) {
      throw new FranjaNuevaNoDeclaradaError();
    }

    const rangoNuevo = RangoHorario.crear(
      inicio.toISOString(),
      new Date(inicio.getTime() + duracionMs).toISOString(),
    );

    return {
      tipo: 'APROBADA',
      rangoNuevo,
      observacion: ObservacionDeResolucion.opcional(comando.observacion),
    };
  }

  /**
   * Traduce el veredicto al error que corresponde.
   *
   * MISMO REPARTO QUE EN LA SOLICITUD: el limite de RN-13 es un hecho estable y
   * va por 403, cuyo mensaje el filtro global deja pasar —recepcion necesita leer
   * «ya se movio dos veces» para explicarselo al paciente al telefono—; el estado
   * es una carrera y va por 409.
   *
   * EL PARAMETRO ES `MotivoDeAplicacion`, NO `MotivoDeRechazo`, y eso es lo que
   * hace honesto este switch. `FUERA_DE_PLAZO` no puede llegar aqui —
   * `evaluarAplicacion` no comprueba el plazo— y la primera version lo «trataba»
   * agrupandolo con el limite, lo que habria producido el mensaje «ya se movio dos
   * veces» para un rechazo que no era ese. Con el tipo estrecho el caso es
   * inexpresable, y si la politica empezara a devolverlo el compilador lo diria.
   */
  private static errorDe(motivo: MotivoDeAplicacion, cita: CitaParaMover): Error {
    switch (motivo) {
      case MotivoDeRechazo.ESTADO_NO_REPROGRAMABLE:
        return new CitaNoReprogramableError(cita.estado);

      case MotivoDeRechazo.LIMITE_ALCANZADO:
        return new LimiteDeReprogramacionesAlcanzadoError(
          cita.vecesReprogramada,
        );
    }
  }
}
